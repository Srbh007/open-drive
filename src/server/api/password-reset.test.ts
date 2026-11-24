// @vitest-environment node
// Purpose: forgotten passwords (OD-136 Phase E): owner/admin reset route, Google-session password change, signedInWithGoogle on /me.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { auditLog, teamMembers, teams, userCredentials, users } from '@/server/db/schema'

let db: TestDb
let allow = true
let session: { id: string; sv: number; via?: 'google' | 'password' | 'demo'; viaAt?: number } = { id: '', sv: 0 }
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('@/server/ratelimit', () => ({ createLimiter: () => ({ limit: async () => ({ success: allow }) }) }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => ({ user: { ...session } })) }))

const resetRoute = await import('@/app/api/v1/admin/users/[id]/password/route')
const myPasswordRoute = await import('@/app/api/v1/me/password/route')
const meRoute = await import('@/app/api/v1/me/route')
const { passwordSignIn } = await import('@/server/services/auth-credentials')
const { hashPassword } = await import('@/server/password')
const { clearUserCache } = await import('@/server/user-cache')

type U = typeof users.$inferSelect
let s: Seed
let adminA: U
let adminB: U
let member: U
let stranger: U
const IP = '203.0.113.9'

async function mk(email: string, role: 'user' | 'admin', password?: string): Promise<U> {
  const [u] = await db.insert(users).values({ googleSub: `g-${email}`, email, name: email, status: 'approved', role }).returning()
  if (password) await db.insert(userCredentials).values({ userId: u.id, passwordHash: await hashPassword(password) })
  return u
}

beforeEach(async () => {
  db = await createTestDb()
  allow = true
  s = await seed(db)
  adminA = await mk('admin-a@example.com', 'admin')
  adminB = await mk('admin-b@example.com', 'admin')
  member = await mk('member@example.com', 'user', 'oldpass1234')
  stranger = await mk('stranger@example.com', 'user', 'strangerpass1')
  const [team] = await db.insert(teams).values({ name: 'A team', adminId: adminA.id }).returning()
  await db.insert(teamMembers).values({ teamId: team.id, userId: member.id })
  clearUserCache()
  session = { id: s.owner.id, sv: 0 }
})

const reset = (targetId: string, body: unknown) =>
  resetRoute.PUT(
    new Request(`https://drive.example.com/api/v1/admin/users/${targetId}/password`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: targetId }) },
  )
const changeMine = (body: unknown) =>
  myPasswordRoute.PUT(
    new Request('https://drive.example.com/api/v1/me/password', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    { params: Promise.resolve({}) },
  )
const me = () => meRoute.GET(new Request('https://drive.example.com/api/v1/me'), { params: Promise.resolve({}) })
const as = (u: U, via?: 'google' | 'password' | 'demo', viaAt: number | undefined = via ? Date.now() : undefined) => { session = { id: u.id, sv: u.sessionVersion, via, viaAt } }

describe('PUT /admin/users/:id/password', () => {
  it('the owner resets a user and an admin', async () => {
    for (const target of [member, adminB]) {
      const res = await reset(target.id, { newPassword: 'brandnew-pass1' })
      expect(res.status).toBe(200)
      expect(((await res.json()) as { data: unknown }).data).toEqual({ reset: true })
    }
  })

  it('the owner cannot reset the owner or themselves (403)', async () => {
    expect((await reset(s.owner.id, { newPassword: 'brandnew-pass1' })).status).toBe(403)
    const [other] = await db.insert(users).values({ googleSub: 'g-o2', email: 'o2@example.com', name: 'O2', status: 'approved', role: 'owner' }).returning()
    expect((await reset(other.id, { newPassword: 'brandnew-pass1' })).status).toBe(403)
  })

  it('an admin resets a member of their team', async () => {
    as(adminA)
    const res = await reset(member.id, { newPassword: 'brandnew-pass1' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: unknown }).data).toEqual({ reset: true })
  })

  it('an admin cannot reset a non-member, another admin, the owner or themselves (403)', async () => {
    as(adminA)
    for (const target of [stranger, adminB, s.owner, adminA]) {
      expect((await reset(target.id, { newPassword: 'brandnew-pass1' })).status).toBe(403)
    }
    expect(await passwordSignIn({ email: stranger.email, password: 'strangerpass1', mode: 'signin' }, IP)).toMatchObject({ id: stranger.id })
  })

  it('a plain user is refused by the role check (403)', async () => {
    as(member)
    expect((await reset(stranger.id, { newPassword: 'brandnew-pass1' })).status).toBe(403)
  })

  it('an unknown target is 404', async () => {
    expect((await reset('00000000-0000-4000-8000-000000000000', { newPassword: 'brandnew-pass1' })).status).toBe(404)
  })

  it('bumps session_version, kills the old session, swaps the password and writes the audit row', async () => {
    // The member has a live session at sv 0.
    session = { id: member.id, sv: 0, via: 'password' }
    expect((await me()).status).toBe(200)
    const oldSession = { ...session }

    session = { id: s.owner.id, sv: 0 }
    expect((await reset(member.id, { newPassword: 'brandnew-pass1' })).status).toBe(200)

    const [after] = await db.select().from(users).where(eq(users.id, member.id))
    expect(after.sessionVersion).toBe(member.sessionVersion + 1)
    session = oldSession
    expect((await me()).status).toBe(401)

    expect(await passwordSignIn({ email: member.email, password: 'brandnew-pass1', mode: 'signin' }, IP)).toMatchObject({ id: member.id })
    expect(await passwordSignIn({ email: member.email, password: 'oldpass1234', mode: 'signin' }, IP)).toBeNull()

    const rows = await db.select().from(auditLog).where(eq(auditLog.action, 'user.password_reset'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ target: member.id, userId: s.owner.id })
  })

  it('works for an account that had no password yet (creates the credential)', async () => {
    const noPw = await mk('nopw@example.com', 'user')
    expect((await reset(noPw.id, { newPassword: 'brandnew-pass1' })).status).toBe(200)
    expect(await passwordSignIn({ email: noPw.email, password: 'brandnew-pass1', mode: 'signin' }, IP)).toMatchObject({ id: noPw.id })
  })

  it('rejects a short password with 400 and changes nothing', async () => {
    expect((await reset(member.id, { newPassword: 'short' })).status).toBe(400)
    expect((await reset(member.id, {})).status).toBe(400)
    expect(await passwordSignIn({ email: member.email, password: 'oldpass1234', mode: 'signin' }, IP)).toMatchObject({ id: member.id })
  })

  it('is rate limited (429 RATE_LIMITED)', async () => {
    allow = false
    const res = await reset(member.id, { newPassword: 'brandnew-pass1' })
    expect(res.status).toBe(429)
    expect(await res.text()).toMatch(/Too many attempts/)
    allow = true
    expect(await db.select().from(auditLog).where(eq(auditLog.action, 'user.password_reset'))).toHaveLength(0)
  })
})

describe('PUT /me/password by sign-in method', () => {
  it('a Google session replaces an existing password without the current one', async () => {
    as(member, 'google')
    const res = await changeMine({ newPassword: 'googlenew-pass1' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: unknown }).data).toEqual({ hasPassword: true, signedOut: true })
    expect(await passwordSignIn({ email: member.email, password: 'googlenew-pass1', mode: 'signin' }, IP)).toMatchObject({ id: member.id })
    expect(await passwordSignIn({ email: member.email, password: 'oldpass1234', mode: 'signin' }, IP)).toBeNull()
  })

  it('a Google session older than 15 minutes needs the current password (403 with the re-sign-in hint)', async () => {
    as(member, 'google', Date.now() - 16 * 60_000)
    const res = await changeMine({ newPassword: 'googlenew-pass1' })
    expect(res.status).toBe(403)
    expect(await res.text()).toMatch(/sign in with Google again/)
    expect((await changeMine({ currentPassword: 'oldpass1234', newPassword: 'googlenew-pass1' })).status).toBe(200)
  })

  it('a Google session without viaAt does not count as recent', async () => {
    session = { id: member.id, sv: member.sessionVersion, via: 'google' }
    expect((await changeMine({ newPassword: 'googlenew-pass1' })).status).toBe(403)
  })

  it('a password session still needs the current password (403 without, 200 with)', async () => {
    as(member, 'password')
    expect((await changeMine({ newPassword: 'googlenew-pass1' })).status).toBe(403)
    expect((await changeMine({ currentPassword: 'wrong-wrong1', newPassword: 'googlenew-pass1' })).status).toBe(403)
    expect((await changeMine({ currentPassword: 'oldpass1234', newPassword: 'googlenew-pass1' })).status).toBe(200)
  })

  it('a demo session or one without via still needs the current password', async () => {
    as(member, 'demo')
    expect((await changeMine({ newPassword: 'googlenew-pass1' })).status).toBe(403)
    as(member)
    expect((await changeMine({ newPassword: 'googlenew-pass1' })).status).toBe(403)
  })
})

describe('GET /me signedInWithGoogle', () => {
  it('is true only for a Google session', async () => {
    as(member, 'google')
    expect(((await (await me()).json()) as { data: unknown }).data).toMatchObject({ signedInWithGoogle: true, hasPassword: true })
    as(member, 'google', Date.now() - 16 * 60_000)
    expect(((await (await me()).json()) as { data: unknown }).data).toMatchObject({ signedInWithGoogle: false })
    for (const via of ['password', 'demo', undefined] as const) {
      as(member, via)
      expect(((await (await me()).json()) as { data: unknown }).data).toMatchObject({ signedInWithGoogle: false })
    }
  })
})
