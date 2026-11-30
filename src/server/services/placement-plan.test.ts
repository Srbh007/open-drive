// @vitest-environment node
// Purpose: placement pointer in Postgres, plan caps, project pinning, release into used space, cancel (OD-137 phase A, round 2).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { addDrive, addFile, fakeCreateFolder } from '@/test/smart'
import { cacheEntries, driveAccounts, uploadReservations } from '@/server/db/schema'

let db: TestDb
let userId = ''
const about = new Map<string, { usage: string; limit?: string }>()
const getDriveAbout = vi.fn(async (id: string) => ({ user: { emailAddress: 'x@example.com' }, storageQuota: about.get(id) ?? { usage: '0' } }))
const trashFiles = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined)
const createFolderIn = vi.fn((...a: [string, string, string]) => fakeCreateFolder(() => db)(...a))
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => ({ user: { id: userId, sv: 0 } })) }))
vi.mock('@/server/google/changes', () => ({ getDriveAbout: (id: string) => getDriveAbout(id) }))
vi.mock('@/server/services/file-ops', async (orig) => ({
  ...(await orig<typeof import('@/server/services/file-ops')>()),
  createFolderIn: (...a: [string, string, string]) => createFolderIn(...a),
  patchFile: vi.fn(),
  trashFiles: (...a: unknown[]) => trashFiles(...a),
}))

const { createCustomFolder } = await import('./custom-folders')
const { clearUserCache } = await import('@/server/user-cache')
const { cacheSet } = await import('@/server/ttl-cache')
const planRoute = await import('@/app/api/v1/uploads/plan/[placementId]/route')
const { planUpload, poolDrives, freshQuota, releaseReservation, cancelPlan, MAX_PLAN_DIRECTORIES } = await import('./placement')

const FOLDER = 'application/vnd.google-apps.folder'
let s: Seed
let driveC: Awaited<ReturnType<typeof addDrive>>
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  const t = (n: number) => new Date(Date.UTC(2026, 0, 1 + n))
  await db.update(driveAccounts).set({ createdAt: t(0) }).where(eq(driveAccounts.id, s.driveA.id))
  await db.update(driveAccounts).set({ createdAt: t(1) }).where(eq(driveAccounts.id, s.driveB.id))
  driveC = await addDrive(db, 'Ops', { createdAt: t(2) })
  about.clear()
  getDriveAbout.mockClear()
  createFolderIn.mockClear()
  trashFiles.mockClear()
  userId = s.owner.id
  clearUserCache()
})

const setQuota = (id: string, total: number, used = 0) => about.set(id, { usage: String(used), limit: String(total) })
const f = (path: string, size = 10) => ({ path, size })
const rows = () => db.select().from(uploadReservations)
const reserve = (driveId: string, bytes: number, owner: string, placementId: string) =>
  db.insert(uploadReservations).values({ placementId, driveAccountId: driveId, userId: owner, bytes, expiresAt: new Date(Date.now() + 3_600_000) })
const setPointer = async (driveId: string) => {
  await db.delete(cacheEntries).where(eq(cacheEntries.key, `rr:${s.owner.id}`))
  await db.insert(cacheEntries).values({ key: `rr:${s.owner.id}`, value: driveId, expiresAt: new Date(Date.now() + 3_600_000) })
}
const getPointer = async () => (await db.select().from(cacheEntries).where(eq(cacheEntries.key, `rr:${s.owner.id}`)))[0]?.value ?? null

describe('round-robin pointer in Postgres', () => {
  it('a whole plan stores it in cache_entries; a failed plan restores the previous value', async () => {
    await setPointer(s.driveA.id)
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('a.txt')] })
    expect(p.assignments[0].driveAccountId).toBe(s.driveB.id)
    expect(await getPointer()).toBe(s.driveB.id)
    createFolderIn.mockRejectedValueOnce(new Error('boom'))
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('dir/a.txt')] })).rejects.toThrow('boom')
    expect(await getPointer()).toBe(s.driveB.id)
    expect(await rows()).toHaveLength(1)
  })

  it('a first-ever plan that fails clears the pointer again', async () => {
    createFolderIn.mockRejectedValueOnce(new Error('boom'))
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('dir/a.txt')] })).rejects.toThrow('boom')
    expect(await getPointer()).toBeNull()
    expect(await rows()).toEqual([])
  })

  it('a failed spread plan restores the pointer too', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Ptr' })
    await setPointer(s.driveB.id)
    createFolderIn.mockRejectedValueOnce(new Error('boom'))
    await expect(planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('1'), f('2')] })).rejects.toThrow('boom')
    expect(await getPointer()).toBe(s.driveB.id)
    expect(await rows()).toEqual([])
  })

  it('a spread plan moves the pointer to the last picked Drive', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Ptr2' })
    await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('1'), f('2')] })
    expect(await getPointer()).toBe(s.driveB.id)
  })
})

describe('plan caps', () => {
  it('more than 500 distinct folders is a 400; so is nesting deeper than 64', async () => {
    const many = Array.from({ length: MAX_PLAN_DIRECTORIES + 1 }, (_, i) => f(`d${i}/a.txt`))
    await expect(planUpload(s.owner, { mode: 'whole', files: many })).rejects.toMatchObject({ status: 400 })
    const deep = Array.from({ length: 65 }, (_, i) => `d${i}`).join('/')
    await expect(planUpload(s.owner, { mode: 'whole', files: [f(`${deep}/a.txt`)] })).rejects.toMatchObject({ status: 400 })
    expect(await rows()).toEqual([])
    expect(createFolderIn).not.toHaveBeenCalled()
  })
})

describe('whole plan pins to an existing top-level project folder', () => {
  it('one Drive holds it: placed there, pointer untouched, no new top folder', async () => {
    await setPointer(s.driveB.id)
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('Social Content/a.txt'), f('Social Content/Ready/b.txt')] })
    expect(p.assignments.every((a) => a.driveAccountId === s.driveA.id)).toBe(true)
    expect(p.assignments[0].folderId).toBe(s.social.id)
    expect(p.assignments[1].folderId).toBe(s.ready.id)
    expect(createFolderIn).not.toHaveBeenCalled()
    expect(await getPointer()).toBe(s.driveB.id)
    expect((await rows())[0]).toMatchObject({ driveAccountId: s.driveA.id, bytes: 20 })
  })

  it('several pool Drives hold the name: 400 and nothing reserved', async () => {
    await addFile(db, s.driveB.id, { name: 'Social Content', parentProviderId: 'rootB', isFolder: true, mimeType: FOLDER })
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('Social Content/a.txt')] })).rejects.toMatchObject({ status: 400 })
    expect(await rows()).toEqual([])
  })

  it('a trashed, nested or non-pool match does not pin: plain round robin', async () => {
    await addFile(db, s.driveB.id, { name: 'Ghost', parentProviderId: 'rootB', isFolder: true, trashed: true, mimeType: FOLDER })
    await addFile(db, s.driveB.id, { name: 'Deep', parentProviderId: 'gSomewhere', isFolder: true, mimeType: FOLDER })
    await setPointer(s.driveA.id)
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('Ghost/a.txt')] })
    expect(p.assignments[0].driveAccountId).toBe(s.driveB.id)
    const q2 = await planUpload(s.owner, { mode: 'whole', files: [f('Deep/a.txt')] })
    expect(q2.assignments[0].driveAccountId).toBe(driveC.id)
  })

  it('files in several top-level folders or at the root never pin', async () => {
    await setPointer(s.driveA.id)
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('Social Content/a.txt'), f('Other/b.txt')] })
    expect(p.assignments[0].driveAccountId).toBe(s.driveB.id)
  })
})

describe('release adds to used space', () => {
  it('moves released bytes into quota_used and the cached quota', async () => {
    setQuota(s.driveA.id, 1000, 100)
    expect(await freshQuota(s.driveA.id)).toEqual({ used: 100, total: 1000 })
    const placementId = crypto.randomUUID()
    await reserve(s.driveA.id, 100, s.owner.id, placementId)
    await releaseReservation(s.owner, placementId, s.driveA.id, 60)
    const [row] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, s.driveA.id))
    expect(row.quotaUsed).toBe(160)
    getDriveAbout.mockClear()
    expect(await freshQuota(s.driveA.id)).toEqual({ used: 160, total: 1000 })
    expect(getDriveAbout).not.toHaveBeenCalled()
    expect((await poolDrives(s.owner)).find((d) => d.id === s.driveA.id)?.freeBytes).toBe(800)
  })

  it('another user or an unknown plan changes nothing', async () => {
    const placementId = crypto.randomUUID()
    await reserve(s.driveA.id, 100, s.owner.id, placementId)
    await releaseReservation(s.editor, placementId, s.driveA.id, 60)
    await releaseReservation(s.owner, crypto.randomUUID(), s.driveA.id, 60)
    const [row] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, s.driveA.id))
    expect(row.quotaUsed).toBe(0)
    expect((await rows())[0].bytes).toBe(100)
  })

  it('releasing more than is left only counts what was reserved', async () => {
    const placementId = crypto.randomUUID()
    await reserve(s.driveA.id, 50, s.owner.id, placementId)
    await releaseReservation(s.owner, placementId, s.driveA.id, 500)
    const [row] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, s.driveA.id))
    expect(row.quotaUsed).toBe(50)
    expect(await rows()).toEqual([])
  })
})

describe('cancelPlan', () => {
  it('gives back the caller\'s own placement only', async () => {
    const mine = crypto.randomUUID()
    const theirs = crypto.randomUUID()
    await reserve(s.driveA.id, 10, s.owner.id, mine)
    await reserve(s.driveB.id, 10, s.owner.id, mine)
    await reserve(s.driveA.id, 20, s.editor.id, theirs)
    expect(await cancelPlan(s.editor, mine)).toEqual({ placementId: mine, released: 0 })
    expect(await rows()).toHaveLength(3)
    expect(await cancelPlan(s.owner, mine)).toEqual({ placementId: mine, released: 2 })
    expect((await rows()).map((r) => r.placementId)).toEqual([theirs])
  })

  it('DELETE route: own plan released, someone else\'s untouched, bad id is 400', async () => {
    const mine = crypto.randomUUID()
    await reserve(s.driveA.id, 10, s.editor.id, mine)
    const call = (id: string) => planRoute.DELETE(new Request(`https://drive.example.com/api/v1/uploads/plan/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ placementId: id }) })
    userId = s.owner.id
    expect((await (await call(mine)).json()).data).toMatchObject({ released: 0 })
    userId = s.editor.id
    clearUserCache()
    const res = await call(mine)
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ placementId: mine, released: 1 })
    expect((await call('nope')).status).toBe(400)
    expect(await rows()).toEqual([])
  })
})

describe('parallel folder creation and rollback races', () => {
  const older = async (driveId: string, parent: string, name: string) =>
    addFile(db, driveId, { name, parentProviderId: parent, isFolder: true, mimeType: FOLDER, createdAt: new Date('2026-01-01T00:00:00Z') })

  it('keeps the oldest same-name folder and trashes its own newer copy', async () => {
    let theirs = ''
    createFolderIn.mockImplementationOnce(async (driveId, parent, name) => {
      theirs = (await older(driveId, parent, name)).id // another plan created it first
      return fakeCreateFolder(() => db)(driveId, parent, name)
    })
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('Fresh/a.txt')] })
    expect(p.assignments[0].folderId).toBe(theirs)
    expect(trashFiles).toHaveBeenCalledTimes(1)
    const [user, ids] = trashFiles.mock.calls[0] as [unknown, string[]]
    expect(user).toMatchObject({ id: s.owner.id })
    expect(ids).toHaveLength(1)
    expect(ids[0]).not.toBe(theirs)
  })

  it('no duplicate means no trash call; a failing trash never fails the plan', async () => {
    const plain = await planUpload(s.owner, { mode: 'whole', files: [f('Solo/a.txt')] })
    expect(plain.assignments[0].folderId).not.toBeNull()
    expect(trashFiles).not.toHaveBeenCalled()
    trashFiles.mockRejectedValueOnce(new Error('google'))
    createFolderIn.mockImplementationOnce(async (driveId, parent, name) => {
      await older(driveId, parent, name)
      return fakeCreateFolder(() => db)(driveId, parent, name)
    })
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('Dupe/a.txt')] })).resolves.toMatchObject({ mode: 'whole' })
  })

  it('rollback leaves the pointer alone when a later plan already moved it', async () => {
    await setPointer(s.driveA.id)
    createFolderIn.mockImplementationOnce(async () => {
      await setPointer(driveC.id) // a later plan moved the pointer on
      throw new Error('boom')
    })
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('dir/a.txt')] })).rejects.toThrow('boom')
    expect(await getPointer()).toBe(driveC.id)
    expect(await rows()).toEqual([])
  })

  it('free space uses the larger of stored and cached used bytes', async () => {
    for (const d of [s.driveB, driveC]) await db.update(driveAccounts).set({ inPool: false }).where(eq(driveAccounts.id, d.id))
    await db.update(driveAccounts).set({ quotaUsed: 900, quotaTotal: 1000 }).where(eq(driveAccounts.id, s.driveA.id))
    await cacheSet(`quota:${s.driveA.id}`, JSON.stringify({ used: 0, total: 1000 }), 60) // stale low cache
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('a', 200)] })).rejects.toMatchObject({ status: 422 })
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('b', 80)] })).resolves.toMatchObject({ totalBytes: 80 })
  })
})
