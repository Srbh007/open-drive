// Purpose: scheduled jobs — Drive sync across all Drives and the daily retention purge (architecture.md §4 retention).
import 'server-only'
import { and, asc, eq, inArray, lt, ne } from 'drizzle-orm'
import { db } from '@/server/db'
import { apiRequestLog, driveAccounts, fileEvents, uploadSessions, webhookDeliveries } from '@/server/db/schema'
import { performIncrementalSync } from '@/server/sync'
import { log } from '@/server/log'
import { purgeExpiredStore } from '@/server/ttl-cache'

const DAY_MS = 86_400_000
export const RETENTION = { requestLogDays: 30, eventDays: 90, deliveryDays: 7, uploadDays: 7 }

/** Oldest-synced Drives first, within a time budget; the next run continues where this one stopped. */
export async function syncAllDrives(budgetMs: number) {
  const started = Date.now()
  const drives = await db.select({ id: driveAccounts.id }).from(driveAccounts).where(eq(driveAccounts.status, 'active')).orderBy(asc(driveAccounts.lastSyncedAt))
  let processed = 0
  let failed = 0
  for (const drive of drives) {
    const remaining = budgetMs - (Date.now() - started)
    if (remaining <= 10_000) break
    try {
      await performIncrementalSync(drive.id, remaining)
      processed++
    } catch (err) {
      failed++
      log.error('Drive sync failed', { driveId: drive.id, err: err instanceof Error ? err.message : String(err) })
    }
  }
  return { processed, failed, pending: drives.length - processed - failed }
}

/** Push-triggered sync of one Drive (Google notified us of a change). */
export async function syncOneDrive(driveId: string): Promise<void> {
  try {
    await performIncrementalSync(driveId, 240_000)
  } catch (err) {
    log.error('Push-triggered sync failed', { driveId, err: err instanceof Error ? err.message : String(err) })
  }
}

export async function purgeExpired() {
  const now = Date.now()
  const logs = await db.delete(apiRequestLog).where(lt(apiRequestLog.at, new Date(now - RETENTION.requestLogDays * DAY_MS))).returning({ id: apiRequestLog.id })
  const events = await db.delete(fileEvents).where(lt(fileEvents.at, new Date(now - RETENTION.eventDays * DAY_MS))).returning({ id: fileEvents.id })
  const deliveries = await db
    .delete(webhookDeliveries)
    .where(and(ne(webhookDeliveries.state, 'pending'), lt(webhookDeliveries.createdAt, new Date(now - RETENTION.deliveryDays * DAY_MS))))
    .returning({ id: webhookDeliveries.id })
  await db.update(uploadSessions).set({ state: 'expired' }).where(and(eq(uploadSessions.state, 'open'), lt(uploadSessions.expiresAt, new Date(now))))
  const uploads = await db
    .delete(uploadSessions)
    .where(and(inArray(uploadSessions.state, ['complete', 'failed', 'expired']), lt(uploadSessions.createdAt, new Date(now - RETENTION.uploadDays * DAY_MS))))
    .returning({ id: uploadSessions.id })
  const { cacheEntries, rateLimits } = await purgeExpiredStore()
  return {
    requestLogs: logs.length,
    events: events.length,
    deliveries: deliveries.length,
    uploads: uploads.length,
    cacheEntries,
    rateLimits,
    at: new Date(now).toISOString(),
  }
}
