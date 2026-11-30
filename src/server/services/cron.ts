// Purpose: scheduled jobs — Drive sync across all Drives, the daily retention purge and its webhook retry pass (architecture.md §4 retention).
import 'server-only'
import { and, asc, eq, inArray, lt, ne } from 'drizzle-orm'
import { db } from '@/server/db'
import { apiRequestLog, driveAccounts, fileEvents, uploadSessions, webhookDeliveries } from '@/server/db/schema'
import { performIncrementalSync } from '@/server/sync'
import { log } from '@/server/log'
import { purgeExpiredStore } from '@/server/ttl-cache'
import { deliverDue } from '@/server/services/webhooks'
import { continueUnfinishedScans } from '@/server/services/sync-control'
import { purgeExpiredReservations } from '@/server/services/placement'

const DAY_MS = 86_400_000
export const RETENTION = { requestLogDays: 30, eventDays: 90, deliveryDays: 7, uploadDays: 7 }
/** Time the daily cleanup spends retrying due webhook deliveries; one deliverDue batch may overrun it by one request timeout. */
export const CLEANUP_WEBHOOK_BUDGET_MS = 60_000
const CLEANUP_WEBHOOK_BATCH = 50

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

/**
 * Retries due webhook deliveries in batches within a time budget. Vercel Hobby has no 1-minute cron, so without
 * this a failed delivery only retries when another event triggers the worker. Never throws: a delivery failure
 * must not fail the daily purge.
 */
async function retryDueWebhooks(budgetMs: number) {
  const started = Date.now()
  const totals = { delivered: 0, retried: 0, failed: 0, error: false }
  try {
    while (Date.now() - started < budgetMs) {
      const batch = await deliverDue(CLEANUP_WEBHOOK_BATCH)
      totals.delivered += batch.delivered
      totals.retried += batch.retried
      totals.failed += batch.failed
      if (batch.delivered + batch.retried + batch.failed === 0) break
    }
  } catch (err) {
    totals.error = true
    log.error('Webhook retry during daily cleanup failed', { err: err instanceof Error ? err.message : String(err) })
  }
  return totals
}

/** The cleanup route's 300 s limit minus a margin for the response; the catch-up sync gets whatever is left. */
const CLEANUP_DEADLINE_MS = 280_000

/**
 * OD-138: the daily catch-up sync of every Drive (Hobby has no 5-minute cron). Isolated: a failure here never fails
 * the purge, and it only runs with a useful amount of time left.
 */
async function catchUpSync(budgetMs: number) {
  if (budgetMs < 30_000) return { processed: 0, failed: 0, pending: null, skipped: 'no time left' }
  try {
    const result = await syncAllDrives(budgetMs)
    // Scans that did not finish today continue in fresh invocations instead of waiting a day.
    return { ...result, continued: await continueUnfinishedScans() }
  } catch (err) {
    log.error('Catch-up sync during daily cleanup failed', { err: err instanceof Error ? err.message : String(err) })
    return { processed: 0, failed: 0, pending: null, error: true }
  }
}

/** Daily retention purge, then a webhook retry pass and a catch-up sync; the purge runs first so neither can block it. */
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
  let reservations = 0
  try {
    reservations = await purgeExpiredReservations()
  } catch (err) {
    // Why: expired reservations are already ignored by placement; a failure here must not fail the daily purge.
    log.error('Upload reservation cleanup failed', { err: err instanceof Error ? err.message : String(err) })
  }
  const webhooks = await retryDueWebhooks(CLEANUP_WEBHOOK_BUDGET_MS)
  const sync = await catchUpSync(CLEANUP_DEADLINE_MS - (Date.now() - now))
  return {
    requestLogs: logs.length,
    events: events.length,
    deliveries: deliveries.length,
    uploads: uploads.length,
    cacheEntries,
    rateLimits,
    reservations,
    webhooks,
    sync,
    at: new Date(now).toISOString(),
  }
}
