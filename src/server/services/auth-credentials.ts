// Purpose: email + password sign-in and sign-up (docs/spec-v3-access.md §7). Server-only:
// the login page only forwards what was typed; every decision (owner, pending, password match) is made here.
import 'server-only'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { userCredentials, users } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { forgetUser } from '@/server/user-cache'
import { hashPassword, PasswordSchema, verifyPassword } from '@/server/password'
import { isOwnerEmail } from '@/server/owner'
import { createLimiter } from '@/server/ratelimit'
import { writeAudit } from '@/server/audit'
import { log } from '@/server/log'

export const PasswordSignInSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: PasswordSchema,
  mode: z.enum(['signin', 'register']).default('signin'),
  name: z.string().trim().max(80).optional(),
})

export const ChangePasswordSchema = z.object({ currentPassword: z.string().max(200).optional(), newPassword: PasswordSchema })

/** Owner or team admin sets a new password for someone who forgot theirs (owner decision D4). */
export const ResetPasswordSchema = z.object({ newPassword: PasswordSchema })

/** How and when this session signed in (copied from the Auth.js session). */
export type SessionSignIn = { via?: 'google' | 'password' | 'demo'; viaAt?: number }

// A Google sign-in proves who someone is only at that moment: a session left open on a shared computer for days
// must not let anyone replace the password without the old one. 15 minutes is enough to open Settings and save.
export const GOOGLE_REAUTH_MS = 15 * 60_000

/** True when this session signed in with Google in the last GOOGLE_REAUTH_MS (owner decision D4). */
export function recentGoogleSignIn(signIn: SessionSignIn | undefined, now = Date.now()): boolean {
  return signIn?.via === 'google' && typeof signIn.viaAt === 'number' && now - signIn.viaAt <= GOOGLE_REAUTH_MS
}

// 10 tries per 10 minutes per email and address, and 30 per email from anywhere (guessing from many addresses).
const loginLimit = createLimiter('rl:login', 10, 600)
const loginEmailLimit = createLimiter('rl:login-email', 30, 600)
const passwordChangeLimit = createLimiter('rl:pw-change', 10, 600)
// Per resetting owner/admin: stops a stolen admin session from cycling members' passwords quickly.
const passwordResetLimit = createLimiter('rl:pw-reset', 10, 600)

// Verified against when no password exists, so a missing account takes as long as a wrong password (no enumeration).
let dummyHash: Promise<string> | null = null
function burnTime(password: string): Promise<boolean> {
  dummyHash ??= hashPassword('not-a-real-password')
  return dummyHash.then((h) => verifyPassword(password, h))
}

async function findByEmail(email: string) {
  const [row] = await db
    .select({ user: users, hash: userCredentials.passwordHash })
    .from(users)
    .leftJoin(userCredentials, eq(userCredentials.userId, users.id))
    .where(eq(users.email, email))
    .limit(1)
  return row
}

/** Creates an account with its password in one transaction. */
async function createAccount(email: string, password: string, name: string | undefined): Promise<UserRow> {
  const passwordHash = await hashPassword(password)
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email,
        name: name || email.split('@')[0],
        role: 'user',
        status: 'pending',
      })
      .returning()
    await tx.insert(userCredentials).values({ userId: user.id, passwordHash })
    return user
  })
}

/**
 * Checks a password sign-in or sign-up and returns the account to sign in, or null (the page shows one generic
 * message, so it never reveals whether an email exists). Sign-up creates a pending account; OWNER_EMAILS addresses
 * cannot sign up here at all — the owner signs in with Google first, then may add a password in Settings.
 */
export async function passwordSignIn(raw: unknown, ip: string): Promise<UserRow | null> {
  const parsed = PasswordSignInSchema.safeParse(raw)
  if (!parsed.success) return null
  const { email, password, mode, name } = parsed.data
  try {
    if (!(await loginLimit.limit(`${email}|${ip}`)).success) return null
    if (!(await loginEmailLimit.limit(email)).success) return null
  } catch (err) {
    log.error('Login rate limiter unavailable', { err: err instanceof Error ? err.message : 'unknown' })
    return null // fail closed: no unthrottled password guessing
  }

  const found = await findByEmail(email)
  if (found?.hash) {
    if (!(await verifyPassword(password, found.hash))) return null
    return found.user.status === 'suspended' ? null : found.user
  }
  if (found) {
    await burnTime(password)
    return null // Google account without a password: it adds one in Settings while signed in
  }

  // Owner addresses are claimed only through Google (Google proves the address; owner decision 2026-11-15), so a
  // password can never create or claim the owner account. After the first Google sign-in the owner adds a password.
  if (isOwnerEmail(email) || mode !== 'register') {
    await burnTime(password)
    return null
  }
  try {
    const user = await createAccount(email, password, name)
    await writeAudit('user.register', user.id, user.id, undefined, ip)
    return user
  } catch (err) {
    // Two sign-ups for one email at the same moment: the unique index rejects the second one.
    log.warn('Password sign-up failed', { err: err instanceof Error ? err.name : 'unknown' })
    return null
  }
}

/**
 * Sets a first password (Google accounts) or changes one; changing needs the current password, except within
 * 15 minutes of a Google sign-in: Google just proved who this is, so a forgotten password can be replaced that
 * way (owner decision D4).
 */
export async function changePassword(user: UserRow, input: z.infer<typeof ChangePasswordSchema>, signIn?: SessionSignIn) {
  if (!(await passwordChangeLimit.limit(user.id)).success) throw new AppError('RATE_LIMITED', 'Too many attempts, try again in a few minutes')
  const [cred] = await db.select().from(userCredentials).where(eq(userCredentials.userId, user.id)).limit(1)
  if (cred && !recentGoogleSignIn(signIn) && !(input.currentPassword && (await verifyPassword(input.currentPassword, cred.passwordHash)))) {
    const message = input.currentPassword ? 'Current password is wrong' : 'Enter your current password, or sign in with Google again to set a new one without it'
    throw new AppError('FORBIDDEN', message)
  }
  const passwordHash = await hashPassword(input.newPassword)
  await db
    .insert(userCredentials)
    .values({ userId: user.id, passwordHash })
    .onConflictDoUpdate({ target: userCredentials.userId, set: { passwordHash, updatedAt: new Date() } })
  // A changed password ends every session (this one too: the page signs out). A first password keeps the session.
  if (cred) await db.update(users).set({ sessionVersion: sql`${users.sessionVersion} + 1` }).where(eq(users.id, user.id))
  forgetUser(user.id)
  await writeAudit(cred ? 'user.password_change' : 'user.password_set', user.id, user.id)
  return { hasPassword: true, signedOut: Boolean(cred) }
}

/**
 * Owner or team admin replaces someone's forgotten password (owner decision D4). Same reach as every other
 * people action (users.ts assertManages). Ends all of that person's sessions; the caller shares the new password.
 */
export async function resetPassword(actor: UserRow, targetId: string, input: z.infer<typeof ResetPasswordSchema>) {
  if (!(await passwordResetLimit.limit(actor.id)).success) throw new AppError('RATE_LIMITED', 'Too many attempts, try again in a few minutes')
  // Loaded on demand: auth.ts imports this file, and the sign-in path (middleware too) should not pull in users.ts.
  const { assertManages } = await import('@/server/services/users')
  const target = await assertManages(actor, targetId)
  const passwordHash = await hashPassword(input.newPassword)
  await db.transaction(async (tx) => {
    await tx
      .insert(userCredentials)
      .values({ userId: target.id, passwordHash })
      .onConflictDoUpdate({ target: userCredentials.userId, set: { passwordHash, updatedAt: new Date() } })
    // Whoever knew or guessed the old password is signed out everywhere.
    await tx.update(users).set({ sessionVersion: sql`${users.sessionVersion} + 1` }).where(eq(users.id, target.id))
  })
  forgetUser(target.id)
  await writeAudit('user.password_reset', target.id, actor.id)
  return { reset: true as const }
}
