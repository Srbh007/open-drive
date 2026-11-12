// Purpose: load files in the background before they are opened (prd F27) — on hover, selection and next/previous
// in the viewer — so opening feels instant. Bytes land in the browser's HTTP cache (the content route allows
// 10 min for versioned, per-user URLs), so the viewer's own request is answered from the cache.
import { API } from "./api-routes"
import { getViewerKind, type ViewerKind } from "./viewers"
import type { FileItem } from "./types"

/** Bigger files are only loaded when opened: hovering must never cost more than this per file. */
export const PREFETCH_MAX_BYTES = 15 * 1024 * 1024
const PREFETCH_KINDS: ReadonlySet<ViewerKind> = new Set(["image", "pdf", "docx", "sheet", "code"])
const MAX_PARALLEL = 2

const loaded = new Set<string>()
const running = new Map<string, AbortController>()

type NetworkInfo = { saveData?: boolean; effectiveType?: string }

/** Data-saver mode or a 2G connection: load nothing in the background. */
export function backgroundLoadingAllowed(): boolean {
  if (typeof navigator === "undefined") return false
  const conn = (navigator as Navigator & { connection?: NetworkInfo }).connection
  return !(conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? ""))
}

/** The URL the viewer uses: cacheable when the file has a Drive version, plain otherwise. */
export function viewUrl(file: FileItem, userId: string | undefined): string {
  return file.version && userId ? API.fileView(file.id, file.version, userId) : API.fileContent(file.id)
}

export function shouldPrefetch(file: FileItem): boolean {
  return !file.isFolder && Boolean(file.version) && file.size <= PREFETCH_MAX_BYTES && PREFETCH_KINDS.has(getViewerKind(file.mimeType))
}

/** Starts loading a file's bytes; the newest request wins when too many are in flight. Safe to call repeatedly. */
export function prefetchFile(file: FileItem, userId: string | undefined): void {
  if (!userId || !shouldPrefetch(file) || !backgroundLoadingAllowed()) return
  const url = viewUrl(file, userId)
  if (loaded.has(url) || running.has(url)) return
  if (running.size >= MAX_PARALLEL) {
    const [oldestUrl, oldest] = running.entries().next().value as [string, AbortController]
    oldest.abort()
    running.delete(oldestUrl)
  }
  const controller = new AbortController()
  running.set(url, controller)
  fetch(url, { signal: controller.signal, credentials: "same-origin", priority: "low" } as RequestInit)
    .then(async (res) => {
      if (!res.ok) return
      await res.arrayBuffer() // read to the end so the browser stores the whole response
      loaded.add(url)
    })
    .catch(() => undefined) // aborted or offline: the viewer simply loads it on open
    .finally(() => { if (running.get(url) === controller) running.delete(url) })
}

const previewed = new Set<string>()

/** Warms the large thumbnail the viewer shows while the real file arrives. */
export function preloadPreview(file: FileItem): void {
  if (!file.hasThumbnail || previewed.has(file.id) || typeof Image === "undefined") return
  previewed.add(file.id)
  const img = new Image()
  img.decoding = "async"
  img.src = API.fileThumbnail(file.id, "l")
}

/** For tests. */
export function resetPrefetchState(): void {
  for (const c of running.values()) c.abort()
  running.clear()
  loaded.clear()
  previewed.clear()
}
