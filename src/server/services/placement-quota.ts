// Purpose: Drive quota freshness and upload space reservations (OD-137) — read, release, cancel and expire.
import 'server-only'
import { and, eq, gt, inArray, lte, sql } from 'drizzle-orm'
import { db } from '@/server/db'
import { driveAccounts, uploadReservations } from '@/server/db/schema'
import type { UserRow } from '@/server/api/actor'
import { getDriveAbout } from '@/server/google/changes'
import { cacheGet, cacheSet } from '@/server/ttl-cache'
import { log } from '@/server/log'

export const QUOTA_TTL_SECONDS = 60

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export type Quota = { used: number; total: number | null }

/** Fresh used/total for a Drive: TTL key `quota:<driveId>` (60 s), else Google about; Google failure → stored values. */
export async function freshQuota(driveAccountId: string): Promise<Quota> {
  const key = `quota:${driveAccountId}`
  const cached = await cacheGet(key)
  if (cached) {
    try {
      return JSON.parse(cached) as Quota // written only by this function
    } catch {
      // Unreadable entry: fall through and refresh it.
    }
  }
  try {
    const about = await getDriveAbout(driveAccountId)
    const quota: Quota = {
      used: parseInt(about.storageQuota?.usage || '0', 10),
      total: about.storageQuota?.limit ? parseInt(about.storageQuota.limit, 10) : null,
    }
    await db.update(driveAccounts).set({ quotaUsed: quota.used, quotaTotal: quota.total }).where(eq(driveAccounts.id, driveAccountId))
    await cacheSet(key, JSON.stringify(quota), QUOTA_TTL_SECONDS)
    return quota
  } catch (err) {
    // Why: a slow or failing Google call must not block uploads; the last synced numbers are close enough.
    log.warn('Drive quota refresh failed; using stored values', { driveId: driveAccountId, err: err instanceof Error ? err.message : String(err) })
    const [row] = await db.select({ used: driveAccounts.quotaUsed, total: driveAccounts.quotaTotal }).from(driveAccounts).where(eq(driveAccounts.id, driveAccountId)).limit(1)
    return row ?? { used: 0, total: null }
  }
}

/** Bytes held by unexpired reservations, per Drive. */
export async function reservedBytes(exec: Pick<Tx, 'select'>, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = await exec
    .select({ driveId: uploadReservations.driveAccountId, bytes: sql<string>`coalesce(sum(${uploadReservations.bytes}), 0)` })
    .from(uploadReservations)
    .where(and(inArray(uploadReservations.driveAccountId, ids), gt(uploadReservations.expiresAt, sql`now()`)))
    .groupBy(uploadReservations.driveAccountId)
  return new Map(rows.map((r) => [r.driveId, Number(r.bytes)]))
}

/** postgres-js returns the row array, PGlite (tests) returns { rows }. */
function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[] // driver returns the row array itself
  return (result as { rows: T[] }).rows // PGlite result shape
}

/** Adds bytes to the cached quota (or caches the stored figure) so free space stays right until Google's own number catches up. */
async function bumpCachedQuota(driveAccountId: string, bytes: number): Promise<void> {
  const key = `quota:${driveAccountId}`
  const cached = await cacheGet(key)
  let quota: Quota | null = null
  if (cached) {
    try {
      const old = JSON.parse(cached) as Quota // written only by this module
      quota = { used: old.used + bytes, total: old.total }
    } catch {
      quota = null
    }
  }
  if (!quota) {
    // drive_accounts.quota_used already includes these bytes (same release transaction).
    const [row] = await db.select({ used: driveAccounts.quotaUsed, total: driveAccounts.quotaTotal }).from(driveAccounts).where(eq(driveAccounts.id, driveAccountId)).limit(1)
    if (!row) return
    quota = row
  }
  await cacheSet(key, JSON.stringify(quota), QUOTA_TTL_SECONDS)
}

/**
 * Called from completeDirect: moves the finished file's bytes from its reservation into the Drive's used space
 * (one statement), then drops reservations that reached 0, all in one transaction.
 */
export async function releaseReservation(user: UserRow, placementId: string, driveAccountId: string, bytes: number): Promise<void> {
  const released = await db.transaction(async (tx) => {
    const result: unknown = await tx.execute(sql`
      WITH old AS (
        SELECT id, bytes FROM upload_reservations
        WHERE placement_id = ${placementId}::uuid AND drive_account_id = ${driveAccountId}::uuid AND user_id = ${user.id}::uuid
        FOR UPDATE
      ), upd AS (
        UPDATE upload_reservations r SET bytes = greatest(r.bytes - ${Math.max(0, bytes)}::bigint, 0)
        FROM old WHERE r.id = old.id
        RETURNING old.bytes - r.bytes AS released
      ), quota AS (
        UPDATE drive_accounts SET quota_used = quota_used + (SELECT coalesce(sum(released), 0) FROM upd)
        WHERE id = ${driveAccountId}::uuid AND EXISTS (SELECT 1 FROM upd)
        RETURNING id
      )
      SELECT coalesce(sum(released), 0)::text AS released FROM upd`)
    await tx.delete(uploadReservations).where(and(eq(uploadReservations.placementId, placementId), lte(uploadReservations.bytes, 0)))
    return Number(rowsOf<{ released: string }>(result)[0]?.released ?? 0)
  })
  if (released > 0) await bumpCachedQuota(driveAccountId, released)
}

/** DELETE /uploads/plan/:placementId — the caller gives back what is left of their own plan (cancelled or failed uploads). */
export async function cancelPlan(user: UserRow, placementId: string): Promise<{ placementId: string; released: number }> {
  const rows = await db
    .delete(uploadReservations)
    .where(and(eq(uploadReservations.placementId, placementId), eq(uploadReservations.userId, user.id)))
    .returning({ id: uploadReservations.id })
  return { placementId, released: rows.length }
}

/** Daily cleanup: reservations of plans that never finished. */
export async function purgeExpiredReservations(): Promise<number> {
  const rows = await db.delete(uploadReservations).where(lte(uploadReservations.expiresAt, sql`now()`)).returning({ id: uploadReservations.id })
  return rows.length
}
