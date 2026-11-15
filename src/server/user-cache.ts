// Purpose: user rows cached briefly per server instance (perf, docs/spec-v3-access.md §10). Kept in its own module
// so auth, actor and the services can clear entries without importing each other.
import 'server-only'
import { eq } from 'drizzle-orm'
import { db } from '@/server/db'
import { users } from '@/server/db/schema'

type UserRow = typeof users.$inferSelect

// Role/status changes on this instance clear the entry at once (forgetUser); other instances within USER_CACHE_MS.
const USER_CACHE_MS = 10_000
const USER_CACHE_MAX = 1000
const userCache = new Map<string, { row: UserRow; until: number }>()

/** Drops a cached user row after a role, status, password or team change. */
export function forgetUser(userId: string): void {
  userCache.delete(userId)
}

/** Test helper. */
export function clearUserCache(): void {
  userCache.clear()
}

export async function loadUserRow(userId: string): Promise<UserRow | undefined> {
  const hit = userCache.get(userId)
  if (hit && hit.until > Date.now()) return hit.row
  const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!row) return undefined
  if (userCache.size >= USER_CACHE_MAX) userCache.clear() // simple bound; rows reload in one query
  userCache.set(userId, { row, until: Date.now() + USER_CACHE_MS })
  return row
}
