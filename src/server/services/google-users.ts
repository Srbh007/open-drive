// Purpose: Google sign-in account rules — find, link or create the account (docs/spec-v3-access.md §7). The only
// place an OWNER_EMAILS address becomes the owner: Google has verified the address, a password form never does.
import 'server-only'
import { eq } from 'drizzle-orm'
import { db } from '@/server/db'
import { userCredentials, users } from '@/server/db/schema'
import { isOwnerEmail } from '@/server/owner'
import { forgetUser } from '@/server/user-cache'

type UserRow = typeof users.$inferSelect
export type GoogleProfile = { sub: string; email: string; verified: boolean; name?: string | null; picture?: string | null }

/**
 * Google sign-in: find the account by Google id, else by the same **verified** email (links Google to a password
 * account), else create it. A verified OWNER_EMAILS address is promoted to approved owner on every sign-in.
 */
export async function upsertGoogleUser(p: GoogleProfile): Promise<UserRow | null> {
  const email = p.email.toLowerCase()
  const isOwner = p.verified && isOwnerEmail(email)
  let [dbUser] = await db.select().from(users).where(eq(users.googleSub, p.sub)).limit(1)
  if (!dbUser && p.verified) {
    ;[dbUser] = await db.select().from(users).where(eq(users.email, email)).limit(1)
    if (dbUser?.googleSub) return null // that email already belongs to another Google account
    // Linking Google to a password account: the password was set without proving the email, so it is dropped
    // (blocks account pre-hijacking); the person sets a new one in Settings.
    if (dbUser) await db.delete(userCredentials).where(eq(userCredentials.userId, dbUser.id))
  } else if (!dbUser && (await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)).length > 0) {
    return null // unverified Google email that already belongs to an account: refuse instead of failing on the index
  }
  if (!dbUser) {
    const [created] = await db
      .insert(users)
      .values({
        googleSub: p.sub,
        email,
        name: p.name || email.split('@')[0],
        image: p.picture,
        role: isOwner ? 'owner' : 'user',
        status: isOwner ? 'approved' : 'pending',
        approvedAt: isOwner ? new Date() : null,
      })
      .returning()
    return created
  }
  // Owner addresses are promoted on every sign-in, so an owner saved earlier as a pending user is never locked out.
  const ownerFix = isOwner && (dbUser.role !== 'owner' || dbUser.status !== 'approved')
    ? { role: 'owner' as const, status: 'approved' as const, approvedAt: new Date() }
    : {}
  const [updated] = await db
    .update(users)
    .set({
      googleSub: p.sub,
      name: p.name || dbUser.name,
      image: p.picture || dbUser.image,
      ...ownerFix,
      // First Google link of an existing account ends every older session (e.g. one opened with a squatted password).
      ...(dbUser.googleSub ? {} : { sessionVersion: dbUser.sessionVersion + 1 }),
    })
    .where(eq(users.id, dbUser.id))
    .returning()
  forgetUser(dbUser.id)
  return updated
}
