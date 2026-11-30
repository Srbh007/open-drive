// @vitest-environment node
// Purpose: placement engine — pool, quota, round robin, reservations, plans (OD-137 phases A+B).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { addDrive, addFile, fakeCreateFolder } from '@/test/smart'
import { auditLog, cacheEntries, customFolderParts, customFolders, driveAccounts, files, uploadReservations, userFolderAccess, users } from '@/server/db/schema'

let db: TestDb
const about = new Map<string, { usage: string; limit?: string }>()
let aboutFails = false
const getDriveAbout = vi.fn(async (id: string) => {
  if (aboutFails) throw new Error('google down')
  return { user: { emailAddress: 'x@example.com' }, storageQuota: about.get(id) ?? { usage: '0' } }
})
const createFolderIn = vi.fn((...a: [string, string, string]) => fakeCreateFolder(() => db)(...a))
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/google/changes', () => ({ getDriveAbout: (id: string) => getDriveAbout(id) }))
vi.mock('@/server/services/file-ops', async (orig) => ({
  ...(await orig<typeof import('@/server/services/file-ops')>()),
  createFolderIn: (...a: [string, string, string]) => createFolderIn(...a),
  patchFile: vi.fn(),
}))

const { createCustomFolder } = await import('./custom-folders')
const { clearUserCache } = await import('@/server/user-cache')
const { purgeExpired } = await import('./cron')
const { updateDrive, listDrivesForUser } = await import('./drives')
const { planUpload, poolDrives, storagePool, freshQuota, releaseReservation, purgeExpiredReservations } = await import('./placement')

let s: Seed
let driveC: Awaited<ReturnType<typeof addDrive>>
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  const t = (n: number) => new Date(Date.UTC(2026, 0, 1 + n))
  // Deterministic round-robin order: A, B, C.
  await db.update(driveAccounts).set({ createdAt: t(0) }).where(eq(driveAccounts.id, s.driveA.id))
  await db.update(driveAccounts).set({ createdAt: t(1) }).where(eq(driveAccounts.id, s.driveB.id))
  driveC = await addDrive(db, 'Ops', { createdAt: t(2) })
  about.clear()
  aboutFails = false
  getDriveAbout.mockClear()
  createFolderIn.mockClear()
  clearUserCache()
})

const setQuota = (id: string, total: number, used = 0) => about.set(id, { usage: String(used), limit: String(total) })
const reserve = (driveId: string, bytes: number, expiresAt = new Date(Date.now() + 3_600_000), userId = s.owner.id, placementId = crypto.randomUUID()) =>
  db.insert(uploadReservations).values({ placementId, driveAccountId: driveId, userId, bytes, expiresAt })
const f = (path: string, size = 10) => ({ path, size })
const pointerKey = (id: string) => `rr:${id}`
const setPointer = async (driveId: string | null, forUser = s.owner.id) => {
  await db.delete(cacheEntries).where(eq(cacheEntries.key, pointerKey(forUser)))
  if (driveId) await db.insert(cacheEntries).values({ key: pointerKey(forUser), value: driveId, expiresAt: new Date(Date.now() + 3_600_000) })
}
const getPointer = async (forUser = s.owner.id) => (await db.select().from(cacheEntries).where(eq(cacheEntries.key, pointerKey(forUser))))[0]?.value ?? null
const rows = () => db.select().from(uploadReservations)

describe('pool', () => {
  it('lists active in-pool Drives; excludes inPool=false and reconnect status', async () => {
    await db.update(driveAccounts).set({ inPool: false }).where(eq(driveAccounts.id, s.driveB.id))
    await db.update(driveAccounts).set({ status: 'reconnect' }).where(eq(driveAccounts.id, driveC.id))
    const pool = await poolDrives(s.owner)
    expect(pool.map((d) => d.id)).toEqual([s.driveA.id])
    expect(pool[0]).toMatchObject({ label: 'Marketing', inPool: true })
  })

  it('only whole-Drive write Drives count; read-only and folder grants give none', async () => {
    expect(await poolDrives(s.viewer)).toEqual([])
    expect((await poolDrives(s.editor)).map((d) => d.id)).toEqual([s.driveA.id])
    const [grantee] = await db.insert(users).values({ googleSub: 'g-fg', email: 'fg@example.com', name: 'FG', status: 'approved', role: 'user' }).returning()
    await db.insert(userFolderAccess).values({ userId: grantee.id, folderId: s.social.id, canEdit: true })
    clearUserCache()
    expect(await poolDrives(grantee)).toEqual([])
  })

  it('free = total - used - active reservations; expired ignored; null total unlimited', async () => {
    setQuota(s.driveA.id, 1000, 300)
    await reserve(s.driveA.id, 200)
    await reserve(s.driveA.id, 999, new Date(Date.now() - 1000))
    const pool = await poolDrives(s.owner)
    expect(pool.find((d) => d.id === s.driveA.id)).toMatchObject({ freeBytes: 500, totalBytes: 1000 })
    expect(pool.find((d) => d.id === s.driveB.id)).toMatchObject({ freeBytes: null, totalBytes: null })
  })

  it('storagePool reports largestFreeBytes and nextDriveId', async () => {
    setQuota(s.driveA.id, 100, 100)
    setQuota(s.driveB.id, 500)
    setQuota(driveC.id, 800, 100)
    const pool = await storagePool(s.owner)
    expect(pool.largestFreeBytes).toBe(700)
    expect(pool.nextDriveId).toBe(s.driveB.id)
    await setPointer(s.driveB.id)
    expect((await storagePool(s.owner)).nextDriveId).toBe(driveC.id)
  })
})

describe('freshQuota', () => {
  it('caches for 60 s (one Google call) and stores values', async () => {
    setQuota(s.driveA.id, 1000, 250)
    expect(await freshQuota(s.driveA.id)).toEqual({ used: 250, total: 1000 })
    expect(await freshQuota(s.driveA.id)).toEqual({ used: 250, total: 1000 })
    expect(getDriveAbout).toHaveBeenCalledTimes(1)
    const [row] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, s.driveA.id))
    expect(row).toMatchObject({ quotaUsed: 250, quotaTotal: 1000 })
  })

  it('falls back to stored values when Google throws', async () => {
    await db.update(driveAccounts).set({ quotaUsed: 42, quotaTotal: 4200 }).where(eq(driveAccounts.id, s.driveB.id))
    aboutFails = true
    expect(await freshQuota(s.driveB.id)).toEqual({ used: 42, total: 4200 })
  })

  it('no limit from Google means unlimited (null total)', async () => {
    about.set(s.driveA.id, { usage: '5' })
    expect(await freshQuota(s.driveA.id)).toEqual({ used: 5, total: null })
  })
})

describe('planUpload validation', () => {
  const whole = (list: { path: string; size: number }[]) => planUpload(s.owner, { mode: 'whole', files: list })
  it.each([['a/../b.txt'], ['./a.txt'], ['a//b.txt'], ['/a.txt'], ['a/./b.txt']])('rejects path %s', async (path) => {
    await expect(whole([f(path)])).rejects.toMatchObject({ status: 400, code: 'VALIDATION' })
  })
  it('rejects duplicate paths', async () => {
    await expect(whole([f('a.txt'), f('a.txt')])).rejects.toMatchObject({ code: 'VALIDATION' })
  })
  it('rejects mode/field mismatches', async () => {
    await expect(planUpload(s.owner, { mode: 'spread', files: [f('a.txt')] })).rejects.toMatchObject({ code: 'VALIDATION' })
    const cf = await createCustomFolder(s.owner, { name: 'P' })
    await expect(planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, targetFolderId: s.social.id, files: [f('a.txt')] })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(planUpload(s.owner, { mode: 'whole', customFolderId: cf.id, files: [f('a.txt')] })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await rows()).toEqual([])
  })
})

describe('whole mode', () => {
  it('picks one Drive with room for the total; next call moves to the next Drive', async () => {
    for (const d of [s.driveA, s.driveB, driveC]) setQuota(d.id, 100)
    const p1 = await planUpload(s.owner, { mode: 'whole', files: [f('a.txt', 30), f('b.txt', 30)] })
    expect(p1).toMatchObject({ mode: 'whole', totalBytes: 60 })
    expect(new Set(p1.assignments.map((a) => a.driveAccountId))).toEqual(new Set([s.driveA.id]))
    expect(p1.assignments.every((a) => a.folderId === null)).toBe(true)
    const p2 = await planUpload(s.owner, { mode: 'whole', files: [f('c.txt', 60)] })
    expect(p2.assignments[0].driveAccountId).toBe(s.driveB.id)
    const p3 = await planUpload(s.owner, { mode: 'whole', files: [f('d.txt', 60)] })
    expect(p3.assignments[0]).toMatchObject({ driveAccountId: driveC.id, driveLabel: 'Ops' })
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, 'upload.plan'))
    expect(audits).toHaveLength(3)
  })

  it('skips Drives that are too full; too big for all gives 422 "Too big for any one Drive"', async () => {
    setQuota(s.driveA.id, 100, 90)
    setQuota(s.driveB.id, 100, 50)
    setQuota(driveC.id, 100, 80)
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('a.txt', 40)] })
    expect(p.assignments[0].driveAccountId).toBe(s.driveB.id)
    const err = await planUpload(s.owner, { mode: 'whole', files: [f('b.txt', 90)] }).catch((e) => e)
    expect(err).toMatchObject({ status: 422, code: 'UNPROCESSABLE' })
    expect(err.message).toContain('Too big for any one Drive')
    expect(await rows()).toHaveLength(1)
  })

  it('empty pool gives 409 CONFLICT', async () => {
    await db.update(driveAccounts).set({ inPool: false })
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('a.txt')] })).rejects.toMatchObject({ status: 409 })
  })

  it('targetFolderId pins that folder\'s Drive, leaves the pointer alone, works with inPool=false', async () => {
    await db.update(driveAccounts).set({ inPool: false }).where(eq(driveAccounts.id, s.driveA.id))
    clearUserCache()
    await setPointer(s.driveB.id)
    const p = await planUpload(s.owner, { mode: 'whole', targetFolderId: s.inbox.id, files: [f('x.txt'), f('sub/y.txt')] })
    expect(p.assignments.every((a) => a.driveAccountId === s.driveA.id)).toBe(true)
    expect(p.assignments.find((a) => a.path === 'x.txt')?.folderId).toBe(s.inbox.id)
    const subId = p.assignments.find((a) => a.path === 'sub/y.txt')?.folderId
    expect(subId).not.toBe(s.inbox.id)
    const [sub] = await db.select().from(files).where(eq(files.id, subId as string))
    expect(sub).toMatchObject({ name: 'sub', parentProviderId: 'gInbox', isFolder: true })
    expect(await getPointer()).toBe(s.driveB.id)
  })

  it('creates each folder once, parents first, and reuses an existing same-name folder', async () => {
    await addFile(db, s.driveA.id, { name: 'exists', parentProviderId: 'rootA', providerFileId: 'gExists', isFolder: true, mimeType: 'application/vnd.google-apps.folder' })
    const p = await planUpload(s.owner, { mode: 'whole', files: [f('exists/a.txt'), f('exists/b.txt'), f('new/deep/c.txt'), f('new/d.txt')] })
    const names = createFolderIn.mock.calls.map((c) => c[2])
    expect(names).not.toContain('exists')
    expect(names.filter((n) => n === 'new')).toHaveLength(1)
    expect(names.indexOf('new')).toBeLessThan(names.indexOf('deep'))
    const folderOf = (path: string) => p.assignments.find((a) => a.path === path)?.folderId
    expect(folderOf('exists/a.txt')).toBe(folderOf('exists/b.txt'))
    expect(folderOf('new/deep/c.txt')).not.toBe(folderOf('new/d.txt'))
  })

  it('a user without write on the target folder is refused', async () => {
    await expect(planUpload(s.viewer, { mode: 'whole', targetFolderId: s.inbox.id, files: [f('x.txt')] })).rejects.toMatchObject({ status: 403 })
  })
})

describe('spread mode', () => {
  it('round robin 1,2,3,1 across three Drives; one part row per (folder, Drive)', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Campaign' })
    const p = await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('1.txt'), f('2.txt'), f('3.txt'), f('4.txt')] })
    expect(p.assignments.map((a) => a.driveAccountId)).toEqual([s.driveA.id, s.driveB.id, driveC.id, s.driveA.id])
    const parts = await db.select().from(customFolderParts).where(eq(customFolderParts.customFolderId, cf.id))
    expect(parts).toHaveLength(3)
    expect(createFolderIn).toHaveBeenCalledTimes(3)
    expect(p.assignments[0].folderId).toBe(p.assignments[3].folderId)
    expect(new Set(p.assignments.map((a) => a.folderId)).size).toBe(3)
    for (const part of parts) expect(p.assignments.find((a) => a.driveAccountId === part.driveAccountId)?.folderId).toBe(part.folderId)
    const p2 = await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('5.txt')] })
    expect(p2.assignments[0].driveAccountId).toBe(s.driveB.id)
  })

  it('skips full Drives', async () => {
    setQuota(s.driveA.id, 10, 10)
    setQuota(s.driveB.id, 1000)
    setQuota(driveC.id, 1000)
    const cf = await createCustomFolder(s.owner, { name: 'Skip' })
    const p = await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('1.txt'), f('2.txt'), f('3.txt')] })
    expect(p.assignments.map((a) => a.driveAccountId)).toEqual([s.driveB.id, driveC.id, s.driveB.id])
  })

  it('subtracts earlier picks from free space within one plan', async () => {
    setQuota(s.driveA.id, 100)
    setQuota(s.driveB.id, 100)
    await db.update(driveAccounts).set({ inPool: false }).where(eq(driveAccounts.id, driveC.id))
    const cf = await createCustomFolder(s.owner, { name: 'Fill' })
    const p = await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('1', 60), f('2', 60), f('3', 40), f('4', 40)] })
    expect(p.assignments.map((a) => a.driveAccountId)).toEqual([s.driveA.id, s.driveB.id, s.driveA.id, s.driveB.id])
    await expect(planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('5', 1)] })).rejects.toMatchObject({ status: 422 })
  })

  it('directories become custom subfolders; files use that subfolder\'s part', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Tree' })
    const p = await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('sub/a.txt'), f('sub/inner/b.txt'), f('top.txt')] })
    const subs = await db.select().from(customFolders)
    expect(subs.map((r) => r.name).sort()).toEqual(['Tree', 'inner', 'sub'])
    const sub = subs.find((r) => r.name === 'sub')
    const inner = subs.find((r) => r.name === 'inner')
    expect(sub?.parentId).toBe(cf.id)
    expect(inner?.parentId).toBe(sub?.id)
    const partOf = async (customId: string | undefined, driveId: string) =>
      (await db.select().from(customFolderParts).where(and(eq(customFolderParts.customFolderId, customId as string), eq(customFolderParts.driveAccountId, driveId))))[0]?.folderId
    expect(p.assignments[0].folderId).toBe(await partOf(sub?.id, p.assignments[0].driveAccountId))
    expect(p.assignments[1].folderId).toBe(await partOf(inner?.id, p.assignments[1].driveAccountId))
    expect(p.assignments[2].folderId).toBe(await partOf(cf.id, p.assignments[2].driveAccountId))
  })

  it('another user\'s custom folder is 404', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Mine' })
    await expect(planUpload(s.editor, { mode: 'spread', customFolderId: cf.id, files: [f('a.txt')] })).rejects.toMatchObject({ status: 404 })
  })
})

describe('reservations', () => {
  it('one row per Drive with summed bytes', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'R' })
    const p = await planUpload(s.owner, { mode: 'spread', customFolderId: cf.id, files: [f('1', 10), f('2', 20), f('3', 30), f('4', 40)] })
    const r = await rows()
    expect(r).toHaveLength(3)
    expect(r.every((x) => x.placementId === p.placementId)).toBe(true)
    const by = new Map(r.map((x) => [x.driveAccountId, x.bytes]))
    expect(by.get(s.driveA.id)).toBe(50)
    expect(by.get(s.driveB.id)).toBe(20)
    expect(by.get(driveC.id)).toBe(30)
    expect(r[0].expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000)
  })

  it('two plans back-to-back do not overbook a Drive with room for only one', async () => {
    setQuota(s.driveA.id, 100)
    await db.update(driveAccounts).set({ inPool: false }).where(eq(driveAccounts.id, s.driveB.id))
    await db.update(driveAccounts).set({ inPool: false }).where(eq(driveAccounts.id, driveC.id))
    await planUpload(s.owner, { mode: 'whole', files: [f('a', 80)] })
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('b', 80)] })).rejects.toMatchObject({ status: 422 })
    expect(await rows()).toHaveLength(1)
  })

  it('failure after reserving deletes the reservation rows', async () => {
    createFolderIn.mockRejectedValueOnce(new Error('google said no'))
    await expect(planUpload(s.owner, { mode: 'whole', files: [f('dir/a.txt', 10)] })).rejects.toThrow('google said no')
    expect(await rows()).toEqual([])
  })

  it('releaseReservation decrements, deletes at 0 and only for the same user', async () => {
    const placementId = crypto.randomUUID()
    await reserve(s.driveA.id, 100, undefined, s.owner.id, placementId)
    await releaseReservation(s.editor, placementId, s.driveA.id, 60)
    expect((await rows())[0].bytes).toBe(100)
    await releaseReservation(s.owner, placementId, s.driveA.id, 60)
    expect((await rows())[0].bytes).toBe(40)
    await releaseReservation(s.owner, placementId, s.driveA.id, 500)
    expect(await rows()).toEqual([])
    await expect(releaseReservation(s.owner, placementId, s.driveA.id, 1)).resolves.toBeUndefined()
  })

  it('purgeExpiredReservations deletes expired rows only; cron purge reports reservations', async () => {
    await reserve(s.driveA.id, 1, new Date(Date.now() - 5000))
    await reserve(s.driveB.id, 2, new Date(Date.now() + 5000))
    expect(await purgeExpiredReservations()).toBe(1)
    expect(await rows()).toHaveLength(1)
    await reserve(s.driveA.id, 3, new Date(Date.now() - 5000))
    const res = await purgeExpired()
    expect(res.reservations).toBe(1)
    expect(await rows()).toHaveLength(1)
  })
})

describe('drives inPool', () => {
  it('updateDrive PATCHes inPool and listDrivesForUser returns it', async () => {
    await updateDrive(s.owner, s.driveA.id, { inPool: false })
    const list = await listDrivesForUser(s.owner)
    expect(list.find((d) => d.id === s.driveA.id)).toMatchObject({ inPool: false })
    expect(list.find((d) => d.id === s.driveB.id)).toMatchObject({ inPool: true })
  })
})
