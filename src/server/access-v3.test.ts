// @vitest-environment node
// Purpose: v3 access model (docs/spec-v3-access.md §1, §3, §5, §8) — own Drives, team Drives for admins, user
// administration limits, Drive management and connect conflicts, against PGlite. Also checks the 0004 migration result.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { driveAccounts, teamMembers, teams, userDriveAccess, users } from '@/server/db/schema'

let db: TestDb
const revokeToken = vi.fn(async () => undefined)
const exchangeCode = vi.fn()
const getGoogleProfile = vi.fn()
const getDriveAbout = vi.fn()
const getRootFolderId = vi.fn()
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/google/tokens', () => ({ forgetAccessToken: vi.fn(async () => undefined) }))
vi.mock('@/server/google/oauth', () => ({
  revokeToken: (...a: unknown[]) => revokeToken(...(a as [])),
  exchangeCode: (...a: unknown[]) => exchangeCode(...a),
  getGoogleProfile: (...a: unknown[]) => getGoogleProfile(...a),
  getDriveAbout: (...a: unknown[]) => getDriveAbout(...a),
  getRootFolderId: (...a: unknown[]) => getRootFolderId(...a),
}))
vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'))

const { clearUserCache } = await import('@/server/user-cache')
const { accessibleDriveIds, assertDriveAccess, userScope, manageableDriveIds, ledUserIds } = await import('./access')
const { listUsers, updateUser, getDriveAccess, setDriveAccess, DriveAccessListSchema } = await import('./services/users')
const { updateDrive, disconnectDrive, completeDriveConnect } = await import('./services/drives')
const { encrypt } = await import('./crypto')

type U = typeof users.$inferSelect
let s: Seed
let adminA: U
let adminB: U
let m1: U
let m2: U
let stranger: U
let pendingFree: U
let d1: typeof driveAccounts.$inferSelect
let d2: typeof driveAccounts.$inferSelect
let d3: typeof driveAccounts.$inferSelect

beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  ;[adminA, adminB, m1, m2, stranger, pendingFree] = await db
    .insert(users)
    .values([
      { googleSub: 'g-aa', email: 'aa@example.com', name: 'Admin A', status: 'approved', role: 'admin' },
      { googleSub: 'g-ab', email: 'ab@example.com', name: 'Admin B', status: 'approved', role: 'admin' },
      { googleSub: 'g-m1', email: 'm1@example.com', name: 'Member 1', status: 'approved', role: 'user' },
      { googleSub: 'g-m2', email: 'm2@example.com', name: 'Member 2', status: 'approved', role: 'user' },
      { googleSub: 'g-st', email: 'st@example.com', name: 'Stranger', status: 'approved', role: 'user' },
      { googleSub: 'g-pf', email: 'pf@example.com', name: 'Pending Free', status: 'pending', role: 'user' },
    ])
    .returning()
  const [tA, tB] = await db
    .insert(teams)
    .values([
      { name: 'A', adminId: adminA.id },
      { name: 'B', adminId: adminB.id },
    ])
    .returning()
  // m2 is in both teams; m1 only in A.
  await db.insert(teamMembers).values([
    { teamId: tA.id, userId: m1.id },
    { teamId: tA.id, userId: m2.id },
    { teamId: tB.id, userId: m2.id },
  ])
  const mk = (sub: string, createdBy: string) => ({ googleSub: sub, email: `${sub}@example.com`, label: sub, color: 'drive-3', rootFolderId: `root-${sub}`, refreshTokenEnc: encrypt('rt'), createdBy })
  ;[d1, d2, d3] = await db
    .insert(driveAccounts)
    .values([mk('d-m1', m1.id), mk('d-m2', m2.id), mk('d-st', stranger.id)])
    .returning()
})

describe('Drive visibility', () => {
  it('a user sees and writes their own Drive only', async () => {
    expect(await accessibleDriveIds(m1)).toEqual([d1.id])
    await expect(assertDriveAccess(m1, d1.id, 'write')).resolves.toBeUndefined()
    await expect(assertDriveAccess(m1, d2.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(assertDriveAccess(m1, s.driveA.id, 'read')).rejects.toMatchObject({ status: 403 })
  })

  it('an admin sees and writes Drives of led members, not of non-members or other Drives', async () => {
    expect((await accessibleDriveIds(adminA)).sort()).toEqual([d1.id, d2.id].sort())
    await expect(assertDriveAccess(adminA, d1.id, 'write')).resolves.toBeUndefined()
    await expect(assertDriveAccess(adminA, d3.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(assertDriveAccess(adminA, s.driveA.id, 'read')).rejects.toMatchObject({ status: 403 })
    expect(await accessibleDriveIds(adminB)).toEqual([d2.id])
  })

  it('a user in two teams is visible to both admins; membership changes take effect at once', async () => {
    await expect(assertDriveAccess(adminA, d2.id, 'write')).resolves.toBeUndefined()
    await expect(assertDriveAccess(adminB, d2.id, 'write')).resolves.toBeUndefined()
    await db.delete(teamMembers).where(eq(teamMembers.userId, m2.id))
    clearUserCache() // direct DB change skips the services that clear the 10 s access cache
    await expect(assertDriveAccess(adminA, d2.id, 'read')).rejects.toMatchObject({ status: 403 })
  })

  it('the owner sees every Drive', async () => {
    expect((await accessibleDriveIds(s.owner)).length).toBe(5)
    expect((await userScope(s.owner)).all).toBe(true)
    expect(await manageableDriveIds(s.owner)).toBe('all')
  })

  it('a read-only grant gives read but not write, and a can_edit grant gives write', async () => {
    await db.insert(userDriveAccess).values([
      { userId: stranger.id, driveAccountId: d1.id, canEdit: false },
      { userId: pendingFree.id, driveAccountId: d1.id, canEdit: true },
    ])
    await expect(assertDriveAccess(stranger, d1.id, 'read')).resolves.toBeUndefined()
    await expect(assertDriveAccess(stranger, d1.id, 'write')).rejects.toMatchObject({ status: 403 })
    await expect(assertDriveAccess(pendingFree, d1.id, 'write')).resolves.toBeUndefined()
    // a read-only grant on a Drive you own does not reduce your own rights
    await db.insert(userDriveAccess).values({ userId: m1.id, driveAccountId: d1.id, canEdit: false })
    await expect(assertDriveAccess(m1, d1.id, 'write')).resolves.toBeUndefined()
  })
})

describe('a member promoted to admin', () => {
  it('is no longer led by the former team admin', async () => {
    expect((await manageableDriveIds(adminA)) as string[]).toContain(d1.id)
    expect((await ledUserIds(adminA)).has(m1.id)).toBe(true)
    await db.update(users).set({ role: 'admin' }).where(eq(users.id, m1.id))
    clearUserCache() // direct DB change skips updateUser, which clears it
    expect((await ledUserIds(adminA)).has(m1.id)).toBe(false)
    expect((await manageableDriveIds(adminA)) as string[]).not.toContain(d1.id)
  })
})

describe('DriveAccessListSchema', () => {
  it('rejects the same Drive twice', () => {
    const row = { driveAccountId: d1.id, canSee: true, canEdit: false }
    expect(DriveAccessListSchema.safeParse([row, { ...row, canEdit: true }]).success).toBe(false)
    expect(DriveAccessListSchema.safeParse([row, { ...row, driveAccountId: d2.id }]).success).toBe(true)
  })
})

describe('listUsers', () => {
  it('owner sees everyone; admin sees led members plus unteamed pending users only', async () => {
    expect((await listUsers(s.owner)).length).toBe(9)
    const names = (await listUsers(adminA)).map((u) => u.name).sort()
    expect(names).toEqual(['Member 1', 'Member 2', 'Pending Free'])
    expect((await listUsers(adminB)).map((u) => u.name).sort()).toEqual(['Member 2', 'Pending Free'])
    const m2dto = (await listUsers(adminA)).find((u) => u.id === m2.id)
    expect(m2dto?.teams.map((t) => t.name).sort()).toEqual(['A', 'B'])
  })
})

describe('updateUser limits', () => {
  it('an admin cannot change roles, manage a non-member, or touch another admin or the owner', async () => {
    await expect(updateUser(adminA, m1.id, { role: 'admin' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(adminA, stranger.id, { status: 'suspended' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(adminA, adminB.id, { status: 'suspended' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(adminA, s.owner.id, { status: 'suspended' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(adminA, adminA.id, { status: 'suspended' })).rejects.toMatchObject({ status: 403 })
  })

  it('an admin may approve or suspend a led member', async () => {
    await expect(updateUser(adminA, m1.id, { status: 'suspended' })).resolves.toMatchObject({ status: 'suspended' })
    await expect(updateUser(adminA, m1.id, { status: 'approved' })).resolves.toMatchObject({ status: 'approved' })
  })

  it('demoting an admin who leads a team is a 409; one without teams can be demoted', async () => {
    await expect(updateUser(s.owner, adminA.id, { role: 'user' })).rejects.toMatchObject({ status: 409 })
    await db.delete(teams).where(eq(teams.adminId, adminA.id))
    await expect(updateUser(s.owner, adminA.id, { role: 'user' })).resolves.toMatchObject({ role: 'user' })
  })
})

describe('Drive grants by an admin', () => {
  it('lists only manageable Drives, keeps grants outside reach, and rejects naming Drives outside reach', async () => {
    await db.insert(userDriveAccess).values({ userId: m1.id, driveAccountId: s.driveB.id, canEdit: true }) // given by the owner
    const listed = await getDriveAccess(adminA, m1.id)
    expect(listed.map((d) => d.driveAccountId).sort()).toEqual([d1.id, d2.id].sort())

    await setDriveAccess(adminA, m1.id, [{ driveAccountId: d2.id, canSee: true, canEdit: false }])
    const rows = await db.select().from(userDriveAccess).where(eq(userDriveAccess.userId, m1.id))
    expect(rows.map((r) => r.driveAccountId).sort()).toEqual([d2.id, s.driveB.id].sort())
    expect(rows.find((r) => r.driveAccountId === s.driveB.id)?.canEdit).toBe(true)

    // replacing with an empty list removes only the grants on the admin's Drives
    await setDriveAccess(adminA, m1.id, [])
    expect((await db.select().from(userDriveAccess).where(eq(userDriveAccess.userId, m1.id))).map((r) => r.driveAccountId)).toEqual([s.driveB.id])

    await expect(setDriveAccess(adminA, m1.id, [{ driveAccountId: d3.id, canSee: true, canEdit: false }])).rejects.toMatchObject({ status: 403 })
    await expect(setDriveAccess(adminA, m1.id, [{ driveAccountId: s.driveA.id, canSee: true, canEdit: false }])).rejects.toMatchObject({ status: 403 })
    await expect(getDriveAccess(adminA, stranger.id)).rejects.toMatchObject({ status: 403 })
    await expect(setDriveAccess(adminA, stranger.id, [])).rejects.toMatchObject({ status: 403 })
  })

  it('a plain user cannot manage anyone', async () => {
    await expect(setDriveAccess(m1, m2.id, [])).rejects.toMatchObject({ status: 403 })
  })
})

describe('updateDrive / disconnectDrive', () => {
  it('a stranger gets 403 on both; the owner, the Drive owner and a team admin may act', async () => {
    await expect(updateDrive(stranger, d1.id, { label: 'Hacked' })).rejects.toMatchObject({ status: 403 })
    await expect(disconnectDrive(stranger, d1.id)).rejects.toMatchObject({ status: 403 })
    expect(revokeToken).not.toHaveBeenCalled()
    await expect(updateDrive(m1, d1.id, { label: 'Mine' })).resolves.toEqual({ id: d1.id })
    await expect(updateDrive(adminA, d1.id, { label: 'By admin' })).resolves.toEqual({ id: d1.id })
    await expect(updateDrive(adminB, d1.id, { label: 'Nope' })).rejects.toMatchObject({ status: 403 })
    await expect(updateDrive(s.owner, d3.id, { color: 2 })).resolves.toEqual({ id: d3.id })
    await expect(disconnectDrive(adminA, d1.id)).resolves.toEqual({ id: d1.id })
    expect(revokeToken).toHaveBeenCalledWith('rt')
    expect(await db.select().from(driveAccounts).where(eq(driveAccounts.id, d1.id))).toEqual([])
  })
})

describe('completeDriveConnect', () => {
  const profile = (sub: string) => {
    exchangeCode.mockResolvedValue({ access_token: 'at', refresh_token: 'rt2' })
    getGoogleProfile.mockResolvedValue({ sub, email: `${sub}@example.com` })
    getDriveAbout.mockResolvedValue({ storageQuota: { usage: '10', limit: '100' } })
    getRootFolderId.mockResolvedValue({ id: `root-${sub}` })
  }

  it('refuses a Google account already connected by someone else (409), allows the owner and the same person', async () => {
    profile('d-m1')
    await expect(completeDriveConnect('code', 'ver', stranger)).rejects.toMatchObject({ status: 409 })
    await expect(completeDriveConnect('code', 'ver', m1)).resolves.toBe(d1.id)
    await expect(completeDriveConnect('code', 'ver', s.owner)).resolves.toBe(d1.id)
  })

  it('a new Google account becomes a Drive created by the connecting user', async () => {
    profile('d-new')
    const id = await completeDriveConnect('code', 'ver', stranger)
    const [row] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, id))
    expect(row.createdBy).toBe(stranger.id)
    await expect(assertDriveAccess(stranger, id, 'write')).resolves.toBeUndefined()
  })
})

describe('migration 0004 result', () => {
  it('user_role has exactly user/admin/owner and annotations has no favorite column', async () => {
    const roles = await db.execute(sql`select e.enumlabel as label from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'user_role' order by e.enumsortorder`)
    expect(roles.rows.map((r) => (r as { label: string }).label)).toEqual(['user', 'admin', 'owner'])
    const cols = await db.execute(sql`select column_name from information_schema.columns where table_name = 'annotations'`)
    expect(cols.rows.map((r) => (r as { column_name: string }).column_name)).not.toContain('favorite')
    const sub = await db.execute(sql`select is_nullable from information_schema.columns where table_name = 'users' and column_name = 'google_sub'`)
    expect((sub.rows[0] as { is_nullable: string }).is_nullable).toBe('YES')
  })
})
