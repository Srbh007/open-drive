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

// 10 tries per 10 minutes per email and address, and 30 per email from anywhere (guessing from many addresses).
const loginLimit = createLimiter('rl:login', 10, 600)
const loginEmailLimit = createLimiter('rl:login-email', 30, 600)
const passwordChangeLimit = createLimiter('rl:pw-change', 10, 600)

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

/** Sets a first password (Google accounts) or changes one; changing needs the current password. */
export async function changePassword(user: UserRow, input: z.infer<typeof ChangePasswordSchema>) {
  if (!(await passwordChangeLimit.limit(user.id)).success) throw new AppError('RATE_LIMITED', 'Too many attempts, try again in a few minutes')
  const [cred] = await db.select().from(userCredentials).where(eq(userCredentials.userId, user.id)).limit(1)
  if (cred && !(input.currentPassword && (await verifyPassword(input.currentPassword, cred.passwordHash)))) {
    throw new AppError('FORBIDDEN', 'Current password is wrong')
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
