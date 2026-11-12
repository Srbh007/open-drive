// Purpose: prd F27 — background file loading stays within its limits (size, kinds, versions, data saver, parallel cap).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prefetchFile, PREFETCH_MAX_BYTES, resetPrefetchState, shouldPrefetch, viewUrl } from './prefetch-file'
import type { FileItem } from './types'

const USER = '11111111-1111-4111-8111-111111111111'
const file = (over: Partial<FileItem> = {}): FileItem => ({
  id: crypto.randomUUID(), driveAccountId: 'd', name: 'a.pdf', title: null, mimeType: 'application/pdf', isFolder: false,
  size: 1000, hasThumbnail: true, width: null, height: null, durationMs: null, modifiedAt: null, version: '7', parentId: null, ...over,
})

const fetchMock = vi.fn()
beforeEach(() => {
  resetPrefetchState()
  fetchMock.mockReset()
  fetchMock.mockImplementation(() => new Promise(() => undefined)) // never finishes: stays "running"
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'connection', { value: undefined, configurable: true })
})

describe('which files are loaded ahead', () => {
  it('only small viewable files that have a Drive version', () => {
    expect(shouldPrefetch(file())).toBe(true)
    expect(shouldPrefetch(file({ mimeType: 'image/png' }))).toBe(true)
    expect(shouldPrefetch(file({ size: PREFETCH_MAX_BYTES + 1 }))).toBe(false)
    expect(shouldPrefetch(file({ mimeType: 'video/mp4' }))).toBe(false) // videos stream on open
    expect(shouldPrefetch(file({ mimeType: 'application/zip' }))).toBe(false)
    expect(shouldPrefetch(file({ version: null }))).toBe(false) // no version: URL can't be cached safely
    expect(shouldPrefetch(file({ isFolder: true }))).toBe(false)
  })

  it('builds a per-version, per-user URL', () => {
    const f = file()
    expect(viewUrl(f, USER)).toBe(`/api/v1/files/${f.id}/content?v=7&u=${USER}`)
    expect(viewUrl(f, undefined)).toBe(`/api/v1/files/${f.id}/content`)
  })
})

describe('prefetchFile', () => {
  it('loads a file once, however often it is hovered', () => {
    const f = file()
    prefetchFile(f, USER)
    prefetchFile(f, USER)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(viewUrl(f, USER))
  })

  it('runs at most two at a time and aborts the oldest for the newest', () => {
    const [a, b, c] = [file(), file(), file()]
    prefetchFile(a, USER)
    prefetchFile(b, USER)
    prefetchFile(c, USER)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const signalA = (fetchMock.mock.calls[0][1] as RequestInit).signal
    expect(signalA?.aborted).toBe(true)
    expect((fetchMock.mock.calls[2][1] as RequestInit).signal?.aborted).toBe(false)
  })

  it('does nothing on data saver, without a user, or for big files', () => {
    prefetchFile(file(), undefined)
    prefetchFile(file({ size: PREFETCH_MAX_BYTES * 2 }), USER)
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    prefetchFile(file(), USER)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
