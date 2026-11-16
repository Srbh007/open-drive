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

// Per-user access data (scope, managed Drives, team members) for the same 10 s window (perf, spec §10). Keys are
// "<userId>:<kind>"; forgetUser clears them together with the row.
const accessCache = new Map<string, { value: Promise<unknown>; until: number }>()

/** Drops a cached user row and access data after a role, status, password, grant or team change. */
export function forgetUser(userId: string): void {
  userCache.delete(userId)
  for (const key of accessCache.keys()) if (key.startsWith(`${userId}:`)) accessCache.delete(key)
}

/** Test helper. */
export function clearUserCache(): void {
  userCache.clear()
  accessCache.clear()
}

/**
 * Caches one user's access data in this instance for USER_CACHE_MS. A failed load is not kept. Changes made on
 * another instance reach this one within that window (same trade-off as the user row).
 */
export function userAccessMemo<T>(userId: string, kind: string, load: () => Promise<T>): Promise<T> {
  const key = `${userId}:${kind}`
  const hit = accessCache.get(key)
  if (hit && hit.until > Date.now()) return hit.value as Promise<T> // one kind always stores one type
  if (accessCache.size >= USER_CACHE_MAX * 3) accessCache.clear()
  const value = load()
  accessCache.set(key, { value, until: Date.now() + USER_CACHE_MS })
  value.catch(() => accessCache.delete(key))
  return value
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
