// @vitest-environment node
// Purpose: initial scan (silent, resumable) and incremental Changes-API sync against real Postgres with mocked Google.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { fileEvents, files, syncState } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('./google/changes', () => ({ listScanFiles: vi.fn(), getStartPageToken: vi.fn(), listChanges: vi.fn(), getDriveAbout: vi.fn() }))

const google = await import('./google/changes')
const { performInitialScan, performIncrementalSync } = await import('./sync')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  vi.clearAllMocks()
  vi.mocked(google.getDriveAbout).mockResolvedValue({ user: { emailAddress: 'a@example.com' }, storageQuota: { usage: '500', limit: '1000' } })
})

describe('sync', () => {
  it('scans page by page without events, then stores the changes cursor', async () => {
    vi.mocked(google.listScanFiles)
      .mockResolvedValueOnce({ files: [{ id: 'gS1', name: 'one.jpg', mimeType: 'image/jpeg', parents: ['gReady'] }], nextPageToken: 'p2' })
      .mockResolvedValueOnce({ files: [{ id: 'gS2', name: 'two.jpg', mimeType: 'image/jpeg', parents: ['gReady'] }] })
    vi.mocked(google.getStartPageToken).mockResolvedValueOnce('start-1')

    await performInitialScan(s.driveB.id)

    expect(vi.mocked(google.listScanFiles).mock.calls.map((c) => c[1])).toEqual([null, 'p2'])
    const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, s.driveB.id))
    expect(state).toMatchObject({ pageToken: 'start-1', scanPageToken: null, status: 'synced' })
    expect(await db.select().from(fileEvents)).toHaveLength(0)
  })

  it('applies changes: new file → created, trashed → deleted, removed → row gone', async () => {
    await db.insert(syncState).values({ driveAccountId: s.driveA.id, pageToken: 't1', status: 'synced' })
    vi.mocked(google.listChanges).mockResolvedValueOnce({
      newStartPageToken: 't2',
      changes: [
        { type: 'file', time: '', removed: false, fileId: 'gNew', file: { id: 'gNew', name: 'new.mp4', mimeType: 'video/mp4', parents: ['gReady'], version: '1' } },
        { type: 'file', time: '', removed: false, fileId: 'gImage', file: { id: 'gImage', name: 'banner.jpg', mimeType: 'image/jpeg', parents: ['gReady'], trashed: true, version: '2' } },
        { type: 'file', time: '', removed: true, fileId: 'gNested' },
      ],
    })

    await performIncrementalSync(s.driveA.id)

    const events = await db.select().from(fileEvents).orderBy(fileEvents.id)
    expect(events.map((e) => [e.type, (e.data as { name: string }).name])).toEqual([['created', 'new.mp4'], ['deleted', 'banner.jpg'], ['deleted', 'reel.mov']])
    expect(await db.select().from(files).where(eq(files.providerFileId, 'gNested'))).toHaveLength(0)
    const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, s.driveA.id))
    expect(state.pageToken).toBe('t2')
  })

  it('clears an old error as soon as it holds the lease, returns true, and a new failure sets it again', async () => {
    await db.insert(syncState).values({ driveAccountId: s.driveA.id, pageToken: 't1', status: 'synced', error: 'old failure' })
    vi.mocked(google.listChanges).mockImplementationOnce(async () => {
      const [mid] = await db.select().from(syncState).where(eq(syncState.driveAccountId, s.driveA.id))
      expect(mid.error).toBeNull() // cleared before the work starts, not only after it succeeds
      return { newStartPageToken: 't2', changes: [] }
    })
    expect(await performIncrementalSync(s.driveA.id)).toBe(true)
    vi.mocked(google.listChanges).mockRejectedValueOnce(new Error('google down'))
    await expect(performIncrementalSync(s.driveA.id)).rejects.toThrow('google down')
    const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, s.driveA.id))
    expect(state.error).toBe('google down')
  })

  it('returns false and leaves the error alone while another run holds the lease', async () => {
    await db.insert(syncState).values({ driveAccountId: s.driveA.id, pageToken: 't1', status: 'synced', error: 'old failure', lockedUntil: new Date(Date.now() + 60_000) })
    expect(await performIncrementalSync(s.driveA.id)).toBe(false)
    const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, s.driveA.id))
    expect(state.error).toBe('old failure')
    expect(google.listChanges).not.toHaveBeenCalled()
  })
})
