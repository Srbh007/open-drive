// Purpose: "Download as ZIP" for a real or custom folder, built in the browser (OD-137 D7): the manifest lists every file
// with its path, client-zip streams the archive (ZIP64 when needed), big files arrive in 64 MB Range requests so no
// single server request runs long, and Chrome/Edge write straight to disk. Called only from click handlers.
// To check once on a real file before release: an entry over 4 GB streamed without a known size must come out as a valid
// ZIP64 entry (client-zip writes ZIP64 data descriptors when needed; Windows Explorer and 7-Zip must both open it).
import type { downloadZip as DownloadZip } from "client-zip"
import { toast } from "sonner"
import { api, ApiError } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import type { ManifestEntry } from "@/lib/types"

export type ZipSource = { kind: "folder" | "custom"; id: string; name: string }

const MANIFEST_LIMIT = 1000 // the manifest API maximum
const MAX_MANIFEST_PAGES = 200
const RANGE_FROM_BYTES = 100 * 1024 * 1024
const RANGE_CHUNK_BYTES = 64 * 1024 * 1024
const BLOB_MAX_BYTES = 2 * 1024 * 1024 * 1024 // other browsers hold the whole ZIP in memory
const FETCH_ATTEMPTS = 2
const RANGE_ATTEMPTS = 4
const RANGE_BACKOFF_MS = 500
const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/

type ZipInput = Parameters<typeof DownloadZip>[0] extends Iterable<infer T> | AsyncIterable<infer T> ? T : never
type Progress = { skipped: number; onFile: (done: number) => void }
type Manifest = { list: ManifestEntry[]; leftOut: number }

/** The in-memory ZIP passed the browser limit while streaming (sizes of Google exports are unknown up front). */
class TooBigForBrowser extends Error {}
type FileHandle = { createWritable: () => Promise<WritableStream<Uint8Array>> }
type SavePicker = (opts: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle>

/** A folder name that unzips everywhere (same characters the server replaces in manifest paths). */
function safeRootName(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "").trim()
  return clean || "folder"
}

/** The server's own message for API errors; anything else (network, disk, ZIP) gets the generic "stopped" line. */
function zipError(err: unknown): string {
  return err instanceof ApiError ? err.message : MSG.zipFailed
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === "AbortError"
}

/** Every manifest page; past the page cap the remaining files are counted as left out (reported as skipped). */
async function loadManifest(src: ZipSource, signal: AbortSignal): Promise<Manifest> {
  const path = src.kind === "custom" ? API.customFolderManifest(src.id) : API.folderManifest(src.id)
  const list: ManifestEntry[] = []
  let total = 0
  for (let page = 1; page <= MAX_MANIFEST_PAGES; page += 1) {
    signal.throwIfAborted()
    const { data, meta } = await api.page<ManifestEntry>(path, { page, limit: MANIFEST_LIMIT })
    list.push(...data)
    total = meta.total
    if (data.length === 0 || page * MANIFEST_LIMIT >= meta.total) break
  }
  return { list, leftOut: Math.max(0, total - list.length) }
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = window.setTimeout(resolve, ms)
  signal.addEventListener("abort", () => { window.clearTimeout(timer); reject(signal.reason) }, { once: true })
})

/** One request with a retry; a refused or failed answer throws so the caller can skip the file. */
async function fetchOk(url: string, signal: AbortSignal, range?: string): Promise<Response> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(url, { signal, credentials: "same-origin", headers: range ? { Range: range } : undefined })
      if (res.ok) return res
      lastError = new Error(`HTTP ${res.status}`)
    } catch (err) {
      if (isAbort(err)) throw err
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Download failed")
}

const rangeOf = (start: number, size: number) => `bytes=${start}-${Math.min(start + RANGE_CHUNK_BYTES, size) - 1}`

/** The file's real length from a 206 answer, after checking it starts where we asked; null for a 200 (whole file). */
function checkRange(res: Response, start: number, expectedSize: number): number | null {
  if (res.status === 200 && start === 0) return null
  const m = res.status === 206 ? CONTENT_RANGE.exec(res.headers.get("content-range") ?? "") : null
  if (!m || Number(m[1]) !== start) throw new Error("The server sent a different part of the file")
  const total = Number(m[3])
  // Shorter than listed means the file changed under us; longer is read to its real end.
  if (total < expectedSize) throw new Error("The file is shorter than listed")
  return total
}

async function* readBody(res: Response): AsyncGenerator<Uint8Array> {
  if (!res.body) return
  const reader = res.body.getReader()
  let finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        finished = true
        return
      }
      yield value
    }
  } finally {
    // On an error or an early stop the rest of the response is cancelled, so the request does not keep downloading.
    if (!finished) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

/**
 * A big file as consecutive 64 MB ranges, each requested only when client-zip asks for more bytes. A failed or
 * wrong range (or a broken connection mid-range) is retried from the last byte received, up to 4 times with backoff.
 */
async function* rangedBytes(url: string, size: number, first: Response, firstTotal: number | null, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  let total = firstTotal
  let offset = 0
  let res: Response | null = first
  let failures = 0
  while (total === null || offset < total) {
    try {
      if (!res) {
        res = await fetchOk(url, signal, rangeOf(offset, total ?? size))
        total = checkRange(res, offset, size)
      }
      for await (const chunk of readBody(res)) {
        offset += chunk.byteLength
        yield chunk
      }
      if (total === null) return // the server sent the whole file at once
      failures = 0
    } catch (err) {
      if (isAbort(err) || ++failures >= RANGE_ATTEMPTS) throw err
      await wait(RANGE_BACKOFF_MS * 2 ** (failures - 1), signal)
    }
    res = null
  }
}

/** ZIP entries one by one; a file whose first request fails is skipped and counted, never stops the archive. */
async function* zipEntries(root: string, list: ManifestEntry[], progress: Progress, signal: AbortSignal): AsyncGenerator<ZipInput> {
  if (list.length === 0) yield { name: `${root}/` }
  for (const [i, entry] of list.entries()) {
    progress.onFile(i)
    const url = API.fileContent(entry.fileId)
    const big = entry.exportExt === null && entry.size > RANGE_FROM_BYTES
    let first: Response
    let firstTotal: number | null = null
    try {
      first = await fetchOk(url, signal, big ? rangeOf(0, entry.size) : undefined)
      if (big) firstTotal = checkRange(first, 0, entry.size) // a wrong first range skips the file instead of breaking the ZIP
    } catch (err) {
      if (isAbort(err)) throw err
      progress.skipped += 1
      continue
    }
    const name = `${root}/${entry.path}`
    yield big ? { name, input: rangedBytes(url, entry.size, first, firstTotal, signal) } : { name, input: first }
  }
  progress.onFile(list.length)
}

function savePicker(): SavePicker | null {
  // Chrome/Edge only; TypeScript's DOM types do not include the File System Access picker yet.
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker // feature-checked right here
  return typeof picker === "function" ? picker.bind(window) : null
}

function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Asks for the save place first: the picker needs the click that started this, before any await on the network. */
async function openDiskTarget(fileName: string): Promise<WritableStream<Uint8Array> | null | "cancelled"> {
  const picker = savePicker()
  if (!picker) return null
  try {
    const handle = await picker({ suggestedName: fileName, types: [{ description: MSG.zipArchiveType, accept: { "application/zip": [".zip"] } }] })
    return await handle.createWritable()
  } catch (err) {
    if (isAbort(err)) return "cancelled"
    throw err
  }
}

function showProgress(toastId: string | number | undefined, controller: AbortController, text: string): string | number {
  return toast.loading(text, { id: toastId, duration: Infinity, action: { label: MSG.zipCancel, onClick: () => controller.abort() } })
}

/** Holds the ZIP in memory for browsers without the save picker, stopping once it passes the 2 GB limit. */
async function zipToBlob(body: ReadableStream<Uint8Array>): Promise<Blob> {
  const parts: BlobPart[] = []
  let bytes = 0
  const reader = body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return new Blob(parts, { type: "application/zip" })
    bytes += value.byteLength
    if (bytes > BLOB_MAX_BYTES) {
      await reader.cancel()
      throw new TooBigForBrowser()
    }
    parts.push(value as Uint8Array<ArrayBuffer> /* stream chunks are backed by plain ArrayBuffers, never shared memory */)
  }
}

function failToast(toastId: string | number, err: unknown): void {
  const text = err instanceof TooBigForBrowser ? MSG.zipTooBigForBrowser : zipError(err)
  toast.error(text, { id: toastId, duration: 10_000, action: undefined })
}

/** Builds and saves `<folder name>.zip`, with a progress toast that can cancel; skipped files are reported at the end. */
export async function downloadFolderZip(src: ZipSource): Promise<void> {
  const root = safeRootName(src.name)
  const fileName = `${root}.zip`
  let disk: WritableStream<Uint8Array> | null | "cancelled"
  try {
    disk = await openDiskTarget(fileName)
  } catch (err) {
    toast.error(zipError(err))
    return
  }
  if (disk === "cancelled") return
  const controller = new AbortController()
  const toastId = showProgress(undefined, controller, MSG.zipPreparing)
  try {
    const { list, leftOut } = await loadManifest(src, controller.signal)
    // Known sizes first (Google exports count as 0 here); zipToBlob also stops on the real streamed size.
    if (!disk && list.reduce((sum, e) => sum + e.size, 0) > BLOB_MAX_BYTES) throw new TooBigForBrowser()
    const progress: Progress = { skipped: leftOut, onFile: (done) => showProgress(toastId, controller, MSG.zipProgress(done, list.length)) }
    // Loaded on first use so client-zip stays out of the explorer's first-load JS (performance.md budget).
    const { downloadZip } = await import("client-zip")
    const body = downloadZip(zipEntries(root, list, progress, controller.signal)).body
    if (!body) throw new Error("The ZIP could not be started")
    if (disk) await body.pipeTo(disk, { signal: controller.signal })
    else saveBlob(await zipToBlob(body), fileName)
    toast.success(MSG.zipDone(root), { id: toastId, duration: 6000, action: undefined, description: progress.skipped > 0 ? MSG.zipSkipped(progress.skipped) : undefined })
  } catch (err) {
    if (controller.signal.aborted) toast.dismiss(toastId)
    else {
      controller.abort() // stops any file request still running (e.g. after "too big" or a failed range)
      failToast(toastId, err)
    }
    if (disk) await disk.abort().catch(() => undefined)
  }
}
