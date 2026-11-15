// @vitest-environment node
// Purpose: Google sign-in account rules — find, link, create, owner promotion (docs/spec-v3-access.md §7), against PGlite.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { userCredentials, users } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.stubEnv('OWNER_EMAILS', 'boss@example.com,second@example.com')

const { upsertGoogleUser } = await import('./google-users')
const { hashPassword } = await import('@/server/password')
const { clearUserCache } = await import('@/server/user-cache')

beforeEach(async () => {
  db = await createTestDb()
  clearUserCache()
})

async function pendingWithPassword(email: string) {
  const [u] = await db.insert(users).values({ email, name: 'P', role: 'user', status: 'pending' }).returning()
  await db.insert(userCredentials).values({ userId: u.id, passwordHash: await hashPassword('password123') })
  return u
}

describe('upsertGoogleUser', () => {
  it('creates an approved owner for a new verified owner email', async () => {
    const u = await upsertGoogleUser({ sub: 's-1', email: 'Boss@Example.com', verified: true, name: 'Boss' })
    expect(u).toMatchObject({ email: 'boss@example.com', role: 'owner', status: 'approved', googleSub: 's-1' })
  })

  it('creates a pending user for a new normal email', async () => {
    const u = await upsertGoogleUser({ sub: 's-2', email: 'new@example.com', verified: true })
    expect(u).toMatchObject({ email: 'new@example.com', role: 'user', status: 'pending', googleSub: 's-2' })
  })

  it('does not make an unverified owner email an owner', async () => {
    const u = await upsertGoogleUser({ sub: 's-3', email: 'boss@example.com', verified: false })
    expect(u).toMatchObject({ role: 'user', status: 'pending' })
  })

  it('links a verified email to an existing account: sets sub, drops the password, raises session_version once', async () => {
    const before = await pendingWithPassword('p@example.com')
    const linked = await upsertGoogleUser({ sub: 's-4', email: 'p@example.com', verified: true })
    expect(linked).toMatchObject({ id: before.id, googleSub: 's-4', sessionVersion: before.sessionVersion + 1 })
    expect(await db.select().from(userCredentials).where(eq(userCredentials.userId, before.id))).toHaveLength(0)

    const again = await upsertGoogleUser({ sub: 's-4', email: 'p@example.com', verified: true })
    expect(again?.sessionVersion).toBe(before.sessionVersion + 1)
    const [row] = await db.select().from(users).where(eq(users.id, before.id))
    expect(row.sessionVersion).toBe(before.sessionVersion + 1)
  })

  it('returns null and changes nothing for an unverified email matching an existing account', async () => {
    const before = await pendingWithPassword('p2@example.com')
    expect(await upsertGoogleUser({ sub: 's-5', email: 'p2@example.com', verified: false })).toBeNull()
    const [row] = await db.select().from(users).where(eq(users.id, before.id))
    expect(row).toMatchObject({ googleSub: null, sessionVersion: before.sessionVersion })
    expect(await db.select().from(userCredentials).where(eq(userCredentials.userId, before.id))).toHaveLength(1)
    expect(await db.select().from(users)).toHaveLength(1)
  })

  it('returns null when the email is already linked to a different sub', async () => {
    await db.insert(users).values({ googleSub: 'other', email: 'linked@example.com', name: 'L', status: 'approved' })
    expect(await upsertGoogleUser({ sub: 's-6', email: 'linked@example.com', verified: true })).toBeNull()
    const rows = await db.select().from(users)
    expect(rows).toHaveLength(1)
    expect(rows[0].googleSub).toBe('other')
  })

  it('promotes an existing pending user with an owner email to approved owner when verified', async () => {
    const before = await pendingWithPassword('second@example.com')
    const u = await upsertGoogleUser({ sub: 's-7', email: 'second@example.com', verified: true })
    expect(u).toMatchObject({ id: before.id, role: 'owner', status: 'approved', googleSub: 's-7' })
    expect(u?.approvedAt).toBeInstanceOf(Date)
  })
})
