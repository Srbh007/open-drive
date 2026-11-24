// @vitest-environment node
// Purpose: password sign-in, owner-address refusal and password changes (docs/spec-v3-access.md §7), against PGlite.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { auditLog, userCredentials, users } from '@/server/db/schema'

let db: TestDb
let allow = true
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('@/server/ratelimit', () => ({ createLimiter: () => ({ limit: async () => ({ success: allow }) }) }))
vi.stubEnv('OWNER_EMAILS', 'boss@example.com,second@example.com')

const { passwordSignIn, changePassword, recentGoogleSignIn, GOOGLE_REAUTH_MS } = await import('./auth-credentials')
const { currentUser } = await import('./users')
const { hashPassword } = await import('@/server/password')
const { clearUserCache } = await import('@/server/user-cache')

const IP = '203.0.113.9'
beforeEach(async () => {
  db = await createTestDb()
  allow = true
  clearUserCache()
})

describe('owner addresses', () => {
  it('an owner email with no account gets null for signin and register, and no user row', async () => {
    expect(await passwordSignIn({ email: 'Boss@Example.com', password: 'bosspass123', mode: 'signin' }, IP)).toBeNull()
    expect(await passwordSignIn({ email: 'boss@example.com', password: 'bosspass123', mode: 'register' }, IP)).toBeNull()
    expect(await passwordSignIn({ email: 'second@example.com', password: 'secondpass1', mode: 'register' }, IP)).toBeNull()
    expect(await db.select().from(users)).toHaveLength(0)
    expect(await db.select().from(auditLog).where(eq(auditLog.action, 'owner.bootstrap'))).toHaveLength(0)
  })

  it('an existing owner account with a password signs in by password', async () => {
    const [o] = await db.insert(users).values({ email: 'boss@example.com', name: 'Boss', role: 'owner', status: 'approved' }).returning()
    await db.insert(userCredentials).values({ userId: o.id, passwordHash: await hashPassword('bosspass123') })
    expect(await passwordSignIn({ email: 'boss@example.com', password: 'bosspass123', mode: 'signin' }, IP)).toMatchObject({ id: o.id, role: 'owner' })
    expect(await passwordSignIn({ email: 'boss@example.com', password: 'wrongpass123', mode: 'signin' }, IP)).toBeNull()
  })
})

describe('sign-in and register', () => {
  it('refuses sign-in for an unknown non-owner email', async () => {
    expect(await passwordSignIn({ email: 'nobody@example.com', password: 'whatever123', mode: 'signin' }, IP)).toBeNull()
    expect(await db.select().from(users)).toHaveLength(0)
  })

  it('register creates a pending user with a stored hash; registering the same email again fails', async () => {
    const u = await passwordSignIn({ email: 'new@example.com', password: 'newpass1234', mode: 'register', name: 'Newbie' }, IP)
    expect(u).toMatchObject({ email: 'new@example.com', name: 'Newbie', role: 'user', status: 'pending' })
    const [cred] = await db.select().from(userCredentials).where(eq(userCredentials.userId, u?.id ?? ''))
    expect(cred.passwordHash.startsWith('scrypt$')).toBe(true)
    expect(await passwordSignIn({ email: 'new@example.com', password: 'otherpass123', mode: 'register' }, IP)).toBeNull()
    expect((await db.select().from(auditLog).where(eq(auditLog.action, 'user.register'))).length).toBe(1)
  })

  it('a Google-created account (no credential) cannot be claimed with a password', async () => {
    await db.insert(users).values({ googleSub: 'g-1', email: 'goog@example.com', name: 'G', status: 'approved' })
    expect(await passwordSignIn({ email: 'goog@example.com', password: 'claimpass123', mode: 'register' }, IP)).toBeNull()
    expect(await passwordSignIn({ email: 'goog@example.com', password: 'claimpass123', mode: 'signin' }, IP)).toBeNull()
    expect(await db.select().from(userCredentials)).toHaveLength(0)
  })

  it('a Google owner row cannot be hijacked through owner bootstrap', async () => {
    await db.insert(users).values({ googleSub: 'g-boss', email: 'boss@example.com', name: 'B', status: 'approved', role: 'owner' })
    expect(await passwordSignIn({ email: 'boss@example.com', password: 'attacker123', mode: 'signin' }, IP)).toBeNull()
  })

  it('a suspended user cannot sign in', async () => {
    const u = await passwordSignIn({ email: 'sus@example.com', password: 'suspass1234', mode: 'register' }, IP)
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, u?.id ?? ''))
    expect(await passwordSignIn({ email: 'sus@example.com', password: 'suspass1234', mode: 'signin' }, IP)).toBeNull()
  })

  it('rejects malformed input', async () => {
    expect(await passwordSignIn({ email: 'not-an-email', password: 'longenough1' }, IP)).toBeNull()
    expect(await passwordSignIn({ email: 'a@example.com', password: 'short' }, IP)).toBeNull()
  })

  it('returns null once the rate limit says no, even with the right password', async () => {
    await passwordSignIn({ email: 'rl@example.com', password: 'rlpass12345', mode: 'register' }, IP)
    allow = false
    expect(await passwordSignIn({ email: 'rl@example.com', password: 'rlpass12345', mode: 'signin' }, IP)).toBeNull()
    allow = true
    expect(await passwordSignIn({ email: 'rl@example.com', password: 'rlpass12345', mode: 'signin' }, IP)).not.toBeNull()
  })
})

describe('changePassword', () => {
  it('sets a first password without a current one (Google account)', async () => {
    const [g] = await db.insert(users).values({ googleSub: 'g-2', email: 'g2@example.com', name: 'G2', status: 'approved' }).returning()
    await expect(changePassword(g, { newPassword: 'firstpass123' })).resolves.toEqual({ hasPassword: true, signedOut: false })
    const [after] = await db.select().from(users).where(eq(users.id, g.id))
    expect(after.sessionVersion).toBe(g.sessionVersion)
    expect(await passwordSignIn({ email: 'g2@example.com', password: 'firstpass123', mode: 'signin' }, IP)).toMatchObject({ id: g.id })
  })

  it('via google replaces an existing password without the current one; via password still needs it', async () => {
    const [u] = await db.insert(users).values({ googleSub: 'g-4', email: 'g4@example.com', name: 'G4', status: 'approved' }).returning()
    await db.insert(userCredentials).values({ userId: u.id, passwordHash: await hashPassword('oldpass1234') })
    await expect(changePassword(u, { newPassword: 'newpass1234' }, { via: 'password', viaAt: Date.now() })).rejects.toMatchObject({ status: 403 })
    await expect(changePassword(u, { newPassword: 'newpass1234' }, { via: 'google', viaAt: Date.now() })).resolves.toEqual({ hasPassword: true, signedOut: true })
    const [after] = await db.select().from(users).where(eq(users.id, u.id))
    expect(after.sessionVersion).toBe(u.sessionVersion + 1)
    expect(await passwordSignIn({ email: 'g4@example.com', password: 'newpass1234', mode: 'signin' }, IP)).toMatchObject({ id: u.id })
  })

  it('a Google sign-in older than 15 minutes (or without a time) still needs the current password', async () => {
    const [u] = await db.insert(users).values({ googleSub: 'g-5', email: 'g5@example.com', name: 'G5', status: 'approved' }).returning()
    await db.insert(userCredentials).values({ userId: u.id, passwordHash: await hashPassword('oldpass1234') })
    const stale = { via: 'google' as const, viaAt: Date.now() - GOOGLE_REAUTH_MS - 60_000 }
    await expect(changePassword(u, { newPassword: 'newpass1234' }, stale)).rejects.toMatchObject({ status: 403, message: expect.stringContaining('sign in with Google again') })
    await expect(changePassword(u, { newPassword: 'newpass1234' }, { via: 'google' })).rejects.toMatchObject({ status: 403 })
    await expect(changePassword(u, { currentPassword: 'wrong-wrong1', newPassword: 'newpass1234' }, stale)).rejects.toMatchObject({ status: 403, message: 'Current password is wrong' })
    await expect(changePassword(u, { currentPassword: 'oldpass1234', newPassword: 'newpass1234' }, stale)).resolves.toEqual({ hasPassword: true, signedOut: true })
  })

  it('changing needs the correct current password (403 otherwise)', async () => {
    const [u] = await db.insert(users).values({ googleSub: 'g-3', email: 'g3@example.com', name: 'G3', status: 'approved' }).returning()
    await db.insert(userCredentials).values({ userId: u.id, passwordHash: await hashPassword('oldpass1234') })
    await expect(changePassword(u, { newPassword: 'newpass1234' })).rejects.toMatchObject({ status: 403 })
    await expect(changePassword(u, { currentPassword: 'nope-nope', newPassword: 'newpass1234' })).rejects.toMatchObject({ status: 403 })
    await expect(changePassword(u, { currentPassword: 'oldpass1234', newPassword: 'newpass1234' })).resolves.toEqual({ hasPassword: true, signedOut: true })
    const [after] = await db.select().from(users).where(eq(users.id, u.id))
    expect(after.sessionVersion).toBe(u.sessionVersion + 1)
    expect(await passwordSignIn({ email: 'g3@example.com', password: 'oldpass1234', mode: 'signin' }, IP)).toBeNull()
    expect(await passwordSignIn({ email: 'g3@example.com', password: 'newpass1234', mode: 'signin' }, IP)).toMatchObject({ id: u.id })
  })
})

describe('recentGoogleSignIn and currentUser', () => {
  const now = 1_000_000_000
  it('counts a Google sign-in up to exactly 15 minutes old, nothing else', () => {
    expect(recentGoogleSignIn({ via: 'google', viaAt: now }, now)).toBe(true)
    expect(recentGoogleSignIn({ via: 'google', viaAt: now - GOOGLE_REAUTH_MS }, now)).toBe(true)
    expect(recentGoogleSignIn({ via: 'google', viaAt: now - GOOGLE_REAUTH_MS - 1 }, now)).toBe(false)
    expect(recentGoogleSignIn({ via: 'google' }, now)).toBe(false)
    expect(recentGoogleSignIn({ via: 'password', viaAt: now }, now)).toBe(false)
    expect(recentGoogleSignIn({ via: 'demo', viaAt: now }, now)).toBe(false)
    expect(recentGoogleSignIn(undefined, now)).toBe(false)
  })

  it('currentUser reports signedInWithGoogle only for a recent Google sign-in', async () => {
    const [u] = await db.insert(users).values({ googleSub: 'g-6', email: 'g6@example.com', name: 'G6', status: 'approved' }).returning()
    expect((await currentUser(u, { via: 'google', viaAt: Date.now() })).signedInWithGoogle).toBe(true)
    expect((await currentUser(u, { via: 'google', viaAt: Date.now() - GOOGLE_REAUTH_MS - 60_000 })).signedInWithGoogle).toBe(false)
    expect((await currentUser(u, { via: 'password', viaAt: Date.now() })).signedInWithGoogle).toBe(false)
    expect((await currentUser(u)).signedInWithGoogle).toBe(false)
  })
})
