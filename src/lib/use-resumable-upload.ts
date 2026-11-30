import { useState, useCallback, useEffect, useRef } from 'react'
import { api } from '@/lib/api-client'
import { API } from '@/lib/api-routes'
import { MSG } from '@/lib/messages'

export type UploadState = {
  id: string
  file: File
  title: string
  progress: number
  status: 'pending' | 'uploading' | 'paused' | 'error' | 'success'
  error?: string
  link?: string
  imageLink?: string
  rawLink?: string
  fileId?: string
  /** OD-137: the Drive an automatic upload was planned onto, shown as "→ Drive". */
  destination?: string
}

/** One file of an automatic (planned) upload: where the server placed it and the plan it belongs to. */
export type PlannedUpload = { file: File; driveAccountId: string; folderId: string | null; placementId: string; destination: string }

type QueueItem = { file: File; title: string; driveAccountId: string; folderId?: string; placementId?: string }

type ChunkInfo = {
  start: number
  end: number
  blob: Blob
}

type CompleteData = { file: { id: string }; linkUrl: string; imageLinkUrl: string | null; rawLinkUrl: string }

const CHUNK_SIZE = 8 * 1024 * 1024 // 8 MB, a multiple of 256 KB as Google requires
const MAX_CONCURRENT = 3

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isAbort(err: unknown) {
  return err instanceof Error && err.name === 'AbortError'
}

/** A chunk error retrying cannot fix (a 4xx other than 408/429). */
class FatalUploadError extends Error {}

/** The browser is offline: the file waits and continues on the 'online' event instead of burning its retries. */
class OfflineError extends Error {}

const FIRST_CHUNK_NETWORK_RETRIES = 3
const FIRST_CHUNK_RETRY_MS = 300

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/**
 * `isFirst`: the first chunk of a new Google session. A network TypeError there while online almost always means Google
 * refused the browser's origin (CORS), which retrying cannot fix — so it fails fast with a clear message (OD-138 S4).
 * Offline is different: any chunk then waits for the connection instead.
 */
async function uploadChunk(url: string, chunk: ChunkInfo, totalSize: number, signal: AbortSignal, isFirst = false): Promise<Response> {
  let delay = 1000
  let networkFailures = 0
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes ${chunk.start}-${chunk.end - 1}/${totalSize}` },
        body: chunk.blob,
        signal,
      })
      if (res.ok || res.status === 308) return res
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        throw new FatalUploadError(`Upload failed with status ${res.status}`)
      }
    } catch (err) {
      if (isAbort(err) || err instanceof FatalUploadError) throw err
      if (err instanceof TypeError && isOffline()) throw new OfflineError(MSG.uploadOffline)
      if (isFirst && err instanceof TypeError) {
        networkFailures++
        if (networkFailures > FIRST_CHUNK_NETWORK_RETRIES) throw new FatalUploadError(MSG.uploadGoogleRefused)
        await sleep(FIRST_CHUNK_RETRY_MS)
        continue
      }
    }
    await sleep(delay)
    delay *= 2
  }
  throw new Error('Upload chunk failed after retries')
}

/** Asks Google how much of the file it already has, so an interrupted upload resumes instead of restarting. */
async function getUploadedBytes(url: string, totalSize: number, signal: AbortSignal): Promise<{ next: number; id: string | null }> {
  let delay = 1000
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Range': `bytes */${totalSize}` }, signal })
      if (res.status === 308) {
        const match = res.headers.get('Range')?.match(/bytes=0-(\d+)/)
        return { next: match ? parseInt(match[1], 10) + 1 : 0, id: null }
      }
      if (res.ok) {
        const body: { id?: string } = await res.json().catch(() => ({}))
        return { next: totalSize, id: body.id ?? null }
      }
    } catch (err) {
      if (isAbort(err)) throw err
    }
    await sleep(delay)
    delay *= 2
  }
  return { next: 0, id: null }
}

/**
 * Uploads files straight from the browser to Google Drive in resumable chunks.
 * `folderId` is OUR folder uuid (undefined = the Drive's root); the server resolves Google ids.
 */
export function useResumableUpload(driveAccountId: string, folderId?: string) {
  const [uploads, setUploads] = useState<UploadState[]>([])
  // Files and titles live in refs so the queue never reads stale React state.
  // Each file keeps the Drive/folder it was added for, so navigating away mid-queue never redirects it.
  const items = useRef(new Map<string, QueueItem>())
  const sessionUrls = useRef(new Map<string, string>())
  const activeUploads = useRef(new Set<string>())
  const queue = useRef<string[]>([])
  const abortControllers = useRef(new Map<string, AbortController>())
  const doneIds = useRef(new Set<string>())
  const waitingOnline = useRef(new Set<string>())
  // OD-137: queued/running upload ids per plan; at 0 the plan's held space is freed (O(1) per settled file).
  const placements = useRef(new Map<string, Set<string>>())
  const target = useRef({ driveAccountId, folderId })
  target.current = { driveAccountId, folderId }

  const patch = useCallback((id: string, changes: Partial<UploadState>) => {
    setUploads((prev) => prev.map((u) => (u.id === id ? { ...u, ...changes } : u)))
  }, [])

  const runOne = useCallback(
    async (id: string) => {
      const item = items.current.get(id)
      if (!item) return
      const { file, driveAccountId: itemDrive, folderId: itemFolder, placementId } = item
      const controller = new AbortController()
      abortControllers.current.set(id, controller)
      patch(id, { status: 'uploading' })

      try {
        let url = sessionUrls.current.get(id)
        const isFresh = !url
        if (!url) {
          const data = await api.post<{ sessionUrl: string }>(API.uploadDirect, {
            driveAccountId: itemDrive,
            folderId: itemFolder,
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
          })
          url = data.sessionUrl
          sessionUrls.current.set(id, url)
        }

        // A new session has nothing stored yet, so only a resumed one asks Google where to continue (empty files still ask: that call finishes them).
        let { next: startByte, id: providerFileId } = isFresh && file.size > 0 ? { next: 0, id: null as string | null } : await getUploadedBytes(url, file.size, controller.signal)
        while (startByte < file.size) {
          const endByte = Math.min(startByte + CHUNK_SIZE, file.size)
          const isFirst = isFresh && startByte === 0
          const res = await uploadChunk(url, { start: startByte, end: endByte, blob: file.slice(startByte, endByte) }, file.size, controller.signal, isFirst)
          startByte = endByte
          patch(id, { progress: (startByte / file.size) * 100 })
          if (res.ok) {
            const body: { id?: string } = await res.json().catch(() => ({}))
            providerFileId = body.id ?? providerFileId
          }
        }
        if (!providerFileId) throw new Error('Google did not confirm the upload')

        const done = await api.post<CompleteData>(API.uploadDirectComplete, {
          driveAccountId: itemDrive,
          providerFileId,
          title: items.current.get(id)?.title,
          // OD-137: lets the server release the space it held for this file (it uses Google's size).
          ...(placementId ? { placementId } : {}),
        })
        sessionUrls.current.delete(id)
        doneIds.current.add(id)
        patch(id, {
          status: 'success',
          progress: 100,
          fileId: done.file.id,
          link: done.linkUrl,
          imageLink: done.imageLinkUrl ?? undefined,
          rawLink: done.rawLinkUrl,
        })
      } catch (err) {
        if (isAbort(err)) patch(id, { status: 'paused' })
        else {
          // Offline: shown as an error (so Retry works) and retried by itself when the connection is back.
          if (err instanceof OfflineError) waitingOnline.current.add(id)
          patch(id, { status: 'error', error: err instanceof Error ? err.message : 'Upload failed' })
        }
      } finally {
        abortControllers.current.delete(id)
      }
    },
    [patch],
  )

  /** One file of a plan is done, failed or cancelled; the last one frees the plan's remaining held space (a later retry still uploads). */
  const settle = useCallback((id: string, placementId: string | undefined) => {
    if (!placementId) return
    const pending = placements.current.get(placementId)
    if (!pending || !pending.delete(id) || pending.size > 0) return
    placements.current.delete(placementId)
    api.del<{ released: number }>(API.uploadPlanCancel(placementId)).catch(() => {
      // Best effort: the server also expires held space after 24 h.
    })
  }, [])

  const pump = useCallback(() => {
    while (activeUploads.current.size < MAX_CONCURRENT && queue.current.length > 0) {
      const id = queue.current.shift()
      if (!id || !items.current.has(id)) continue
      activeUploads.current.add(id)
      const placementId = items.current.get(id)?.placementId
      void runOne(id).finally(() => {
        activeUploads.current.delete(id)
        // A file waiting for the connection still needs its plan's held space.
        if (!waitingOnline.current.has(id)) settle(id, placementId)
        pump()
      })
    }
  }, [runOne, settle])

  const enqueue = useCallback(
    (entries: { item: Omit<QueueItem, 'title'>; destination?: string }[]) => {
      const added: UploadState[] = entries.map(({ item, destination }) => {
        const id = crypto.randomUUID()
        const title = item.file.name.replace(/\.[^/.]+$/, '')
        items.current.set(id, { ...item, title })
        if (item.placementId) placements.current.get(item.placementId)?.add(id)
        return { id, file: item.file, title, progress: 0, status: 'pending', destination }
      })
      setUploads((prev) => [...prev, ...added])
      queue.current.push(...added.map((u) => u.id))
      pump()
    },
    [pump],
  )

  const addUploads = useCallback(
    (files: File[], folderOverride?: string) => {
      const { driveAccountId: drive, folderId: folder } = target.current
      enqueue(files.map((file) => ({ item: { file, driveAccountId: drive, folderId: folderOverride ?? folder } })))
    },
    [enqueue],
  )

  /** Files to a Drive named by the caller (the shared queue in UploadsProvider has no Drive of its own). */
  const addUploadsTo = useCallback(
    (driveAccountId: string, files: File[], folderId?: string) => {
      enqueue(files.map((file) => ({ item: { file, driveAccountId, folderId } })))
    },
    [enqueue],
  )

  /** OD-137: each file goes to the Drive and folder the upload plan chose for it. */
  const addPlannedUploads = useCallback(
    (planned: PlannedUpload[]) => {
      for (const p of planned) if (!placements.current.has(p.placementId)) placements.current.set(p.placementId, new Set())
      enqueue(
        planned.map((p) => ({
          item: { file: p.file, driveAccountId: p.driveAccountId, folderId: p.folderId ?? undefined, placementId: p.placementId },
          destination: p.destination,
        })),
      )
    },
    [enqueue],
  )

  const retryUpload = useCallback(
    (id: string) => {
      const item = items.current.get(id)
      if (!item) return
      waitingOnline.current.delete(id)
      // Still holding space for this plan (other files pending): count this file again.
      if (item.placementId) placements.current.get(item.placementId)?.add(id)
      patch(id, { status: 'pending', error: undefined })
      queue.current.push(id)
      pump()
    },
    [patch, pump],
  )

  const cancelUpload = useCallback((id: string) => {
    waitingOnline.current.delete(id)
    const placementId = items.current.get(id)?.placementId
    queue.current = queue.current.filter((qid) => qid !== id)
    abortControllers.current.get(id)?.abort()
    items.current.delete(id)
    sessionUrls.current.delete(id)
    setUploads((prev) => prev.filter((u) => u.id !== id))
    settle(id, placementId)
  }, [settle])

  /** Stops every queued and running upload that has not finished; finished rows stay. */
  const cancelAll = useCallback(() => {
    queue.current = []
    for (const id of [...items.current.keys()]) {
      if (doneIds.current.has(id)) continue
      waitingOnline.current.delete(id)
      settle(id, items.current.get(id)?.placementId)
      abortControllers.current.get(id)?.abort()
      items.current.delete(id)
      sessionUrls.current.delete(id)
    }
    setUploads((prev) => prev.filter((u) => doneIds.current.has(u.id)))
  }, [settle])

  // Files paused by a lost connection continue on their own when it comes back.
  useEffect(() => {
    const resume = () => {
      const ids = [...waitingOnline.current]
      waitingOnline.current.clear()
      for (const id of ids) retryUpload(id)
    }
    window.addEventListener('online', resume)
    return () => window.removeEventListener('online', resume)
  }, [retryUpload])

  const updateTitle = useCallback(
    (id: string, title: string) => {
      const item = items.current.get(id)
      if (item) item.title = title
      patch(id, { title })
    },
    [patch],
  )

  return { uploads, addUploads, addUploadsTo, addPlannedUploads, retryUpload, cancelUpload, cancelAll, updateTitle }
}
