// Purpose: initial scan and incremental Changes-API sync of each connected Drive into the index (prd F4).
import 'server-only'
import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { db } from './db'
import { driveAccounts, syncState } from './db/schema'
import { log } from './log'
import { listScanFiles, getStartPageToken, listChanges, getDriveAbout, type GoogleFile } from './google/changes'
import { parseGoogleFile, removeIndexRows, upsertIndexRows } from './indexer'

const LEASE_MS = 5 * 60 * 1000

/**
 * One sync per Drive at a time (cron and Google push can overlap). The lease is a row-level
 * timestamp, which works through Supabase's transaction pooler where session advisory locks do not.
 */
async function acquireLease(driveAccountId: string): Promise<boolean> {
  await db.insert(syncState).values({ driveAccountId, status: 'initial' }).onConflictDoNothing()
  const rows = await db
    .update(syncState)
    .set({ lockedUntil: new Date(Date.now() + LEASE_MS) })
    .where(and(eq(syncState.driveAccountId, driveAccountId), or(isNull(syncState.lockedUntil), lt(syncState.lockedUntil, new Date()))))
    .returning({ id: syncState.driveAccountId })
  return rows.length > 0
}

async function releaseLease(driveAccountId: string): Promise<void> {
  await db.update(syncState).set({ lockedUntil: null }).where(eq(syncState.driveAccountId, driveAccountId))
}

async function saveState(driveAccountId: string, values: Partial<typeof syncState.$inferInsert>): Promise<void> {
  await db.update(syncState).set({ ...values, updatedAt: new Date() }).where(eq(syncState.driveAccountId, driveAccountId))
}

/**
 * Resumable full scan. The Changes cursor is taken BEFORE the first page, so files changed
 * while a long scan runs are replayed by the next incremental sync instead of being missed.
 */
async function scan(driveAccountId: string, budgetMs: number): Promise<void> {
  const started = Date.now()
  const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, driveAccountId)).limit(1)
  let pageToken = state?.scanPageToken ?? null
  if (!state?.pageToken) await saveState(driveAccountId, { pageToken: await getStartPageToken(driveAccountId) })

  for (;;) {
    if (Date.now() - started > budgetMs) {
      log.info('Initial scan paused for time budget', { driveAccountId })
      return
    }
    const res = await listScanFiles(driveAccountId, pageToken)
    if (res.files.length > 0) await upsertIndexRows(res.files.map((f) => parseGoogleFile(f, driveAccountId)), { silent: true })
    if (!res.nextPageToken) break
    pageToken = res.nextPageToken
    await saveState(driveAccountId, { scanPageToken: pageToken })
  }
  await saveState(driveAccountId, { scanPageToken: null, status: 'synced', error: null })
  log.info('Initial scan complete', { driveAccountId })
}

async function applyChanges(driveAccountId: string, startToken: string, budgetMs: number): Promise<void> {
  const started = Date.now()
  let pageToken = startToken
  for (;;) {
    if (Date.now() - started > budgetMs) return
    const res = await listChanges(driveAccountId, pageToken)
    const upserts: GoogleFile[] = []
    const removed: string[] = []
    for (const change of res.changes) {
      if (change.type !== 'file') continue
      if (change.removed) removed.push(change.fileId)
      else if (change.file) upserts.push(change.file)
    }
    if (upserts.length > 0) await upsertIndexRows(upserts.map((f) => parseGoogleFile(f, driveAccountId)))
    await removeIndexRows(driveAccountId, removed)

    const next = res.nextPageToken ?? res.newStartPageToken
    if (next) {
      pageToken = next
      await saveState(driveAccountId, { pageToken })
    }
    if (!res.nextPageToken) break
  }
  const about = await getDriveAbout(driveAccountId)
  if (about.storageQuota) {
    await db
      .update(driveAccounts)
      .set({ quotaUsed: parseInt(about.storageQuota.usage, 10), quotaTotal: about.storageQuota.limit ? parseInt(about.storageQuota.limit, 10) : null, lastSyncedAt: new Date() })
      .where(eq(driveAccounts.id, driveAccountId))
  }
  await saveState(driveAccountId, { status: 'synced', error: null })
}

/** Runs `run` under the Drive's lease; false when another sync holds it and nothing ran. */
async function withLease(driveAccountId: string, run: () => Promise<void>): Promise<boolean> {
  if (!(await acquireLease(driveAccountId))) {
    log.info('Sync already running for this Drive; skipped', { driveAccountId })
    return false
  }
  try {
    // Why: an old failure must not show as "Sync failed" (or stop the daily catch-up) while this run makes progress;
    // a new failure sets it again below. Backoff counters live in sync-control and are untouched.
    await saveState(driveAccountId, { error: null })
    await run()
    return true
  } catch (error) {
    log.error('Sync failed', { driveAccountId, err: error instanceof Error ? error.message : String(error) })
    await saveState(driveAccountId, { error: error instanceof Error ? error.message.slice(0, 500) : 'Unknown error' })
    throw error
  } finally {
    await releaseLease(driveAccountId)
  }
}

export async function performInitialScan(driveAccountId: string, timeBudgetMs = 240_000): Promise<boolean> {
  return withLease(driveAccountId, () => scan(driveAccountId, timeBudgetMs))
}

/** Continues an unfinished scan first; otherwise applies Drive changes since the stored cursor. False = skipped (lease held). */
export async function performIncrementalSync(driveAccountId: string, timeBudgetMs = 240_000): Promise<boolean> {
  return withLease(driveAccountId, async () => {
    const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, driveAccountId)).limit(1)
    if (!state?.pageToken || state.status === 'initial') return scan(driveAccountId, timeBudgetMs)
    return applyChanges(driveAccountId, state.pageToken, timeBudgetMs)
  })
}
