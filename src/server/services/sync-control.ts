// Purpose: automatic Drive sync without a frequent cron (OD-138 S1/S2) — kicks from page loads, the Sync button and
// Drive connect; a scan that runs out of time continues itself in a fresh invocation; push opens once the scan is done.
import 'server-only'
import { and, eq, inArray, isNull, isNotNull, or } from 'drizzle-orm'
import { env } from '@/env'
import { db } from '@/server/db'
import { driveAccounts, driveWatchChannels, syncState } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { accessibleDriveIds } from '@/server/access'
import { deferWork } from '@/server/defer'
import { performIncrementalSync } from '@/server/sync'
import { cacheDelete, cacheGet, cacheSet } from '@/server/ttl-cache'
import { ensureWatchChannel } from '@/server/services/push'
import { log } from '@/server/log'
import type { SyncRequestResult } from '@/lib/types'

export const SYNC_STALE_MS = 2 * 60_000
export const KICK_TTL_SECONDS = 120
/** Even the Sync button does not restart a Drive kicked this recently. */
export const FORCE_MIN_GAP_MS = 20_000
/** One invocation's time budget; leaves room inside the 300 s function limit for follow-up requests. */
export const RUN_BUDGET_MS = 240_000
/** A scan continues itself at most this many times in a row (about 3.3 hours of scanning) before waiting for the next kick. */
export const MAX_CHAIN_RUNS = 50
/** After this many failed runs in a row, automatic kicks back off (5 min, doubling, up to 6 h). */
export const FAIL_BACKOFF_AFTER = 3
const CHAIN_TTL_SECONDS = 6 * 60 * 60
const CHAIN_RESET_TTL_SECONDS = 10 * 60
const FAIL_COUNT_TTL_SECONDS = 24 * 60 * 60
const PUSH_RETRY_TTL_SECONDS = 60 * 60
/** A Drive needs at least this much of the budget to be worth starting in this invocation. */
const MIN_RUN_MS = 30_000
/** The follow-up request only has to be accepted; the next run happens in that invocation's after(). */
const CONTINUE_TIMEOUT_MS = 5_000

const key = {
  kick: (id: string) => `sync-kick:${id}`,
  chain: (id: string) => `sync-chain:${id}`,
  chainReset: (id: string) => `sync-chain-reset:${id}`,
  fails: (id: string) => `sync-fails:${id}`,
  backoff: (id: string) => `sync-fail:${id}`,
  pushRetry: (id: string) => `sync-push-retry:${id}`,
}
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

type ScanState = { status: string; scanPageToken: string | null; pageToken: string | null }

async function scanState(driveId: string): Promise<ScanState | null> {
  const [row] = await db
    .select({ status: syncState.status, scanPageToken: syncState.scanPageToken, pageToken: syncState.pageToken })
    .from(syncState)
    .where(eq(syncState.driveAccountId, driveId))
    .limit(1)
  return row ?? null
}

const unfinished = (s: ScanState) => s.scanPageToken !== null || s.status === 'initial'
const madeProgress = (before: ScanState | null, after: ScanState) =>
  !before || before.scanPageToken !== after.scanPageToken || before.status !== after.status || before.pageToken !== after.pageToken

// ---------- Continuation in a fresh invocation ----------

let warnedInsecureUrl = false

/** The self-call carries CRON_SECRET, so it only goes to an https app URL (plain http is allowed in development). */
function continuationUrl(driveId: string): URL | null {
  const url = new URL('/api/v1/cron/sync', env.NEXT_PUBLIC_APP_URL)
  if (url.protocol !== 'https:' && env.NODE_ENV !== 'development') {
    if (!warnedInsecureUrl) log.warn('Scan continuation needs an https NEXT_PUBLIC_APP_URL; continuing on the next kick instead')
    warnedInsecureUrl = true
    return null
  }
  url.searchParams.set('drive', driveId)
  return url
}

/** Asks a fresh invocation to continue this Drive; capped per Drive so a stuck scan can never loop for ever. */
export async function continueInFreshInvocation(driveId: string): Promise<void> {
  const runs = Number((await cacheGet(key.chain(driveId))) ?? '0') + 1
  if (runs > MAX_CHAIN_RUNS) {
    log.warn('Scan continuation limit reached; waiting for the next sync kick', { driveId, runs: MAX_CHAIN_RUNS })
    return
  }
  const url = continuationUrl(driveId)
  if (!url) return
  await cacheSet(key.chain(driveId), String(runs), CHAIN_TTL_SECONDS)
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      redirect: 'error', // never forward the secret to another host
      signal: AbortSignal.timeout(CONTINUE_TIMEOUT_MS),
      cache: 'no-store',
    })
    if (!res.ok) log.warn('Scan continuation request was refused', { driveId, status: res.status })
  } catch (err) {
    // A timeout after the request went out is fine; only the error message is logged, never the request headers.
    log.warn('Scan continuation request did not answer in time', { driveId, err: errText(err) })
  }
}

// ---------- One run ----------

/** Opens Google push for a fully scanned Drive with no channel; a failure waits an hour before the next try. */
async function openPushIfMissing(driveId: string): Promise<void> {
  if (await cacheGet(key.pushRetry(driveId))) return
  const [channel] = await db.select({ id: driveWatchChannels.driveAccountId }).from(driveWatchChannels).where(eq(driveWatchChannels.driveAccountId, driveId)).limit(1)
  if (channel) return
  if ((await ensureWatchChannel(driveId)) === 'failed') await cacheSet(key.pushRetry(driveId), '1', PUSH_RETRY_TTL_SECONDS)
}

async function recordFailure(driveId: string): Promise<void> {
  const fails = Number((await cacheGet(key.fails(driveId))) ?? '0') + 1
  await cacheSet(key.fails(driveId), String(fails), FAIL_COUNT_TTL_SECONDS)
  if (fails < FAIL_BACKOFF_AFTER) return
  const delaySeconds = Math.min(6 * 60 * 60, 5 * 60 * 2 ** (fails - FAIL_BACKOFF_AFTER))
  await cacheSet(key.backoff(driveId), String(fails), delaySeconds)
}

async function clearFailures(driveId: string): Promise<void> {
  await Promise.all([cacheDelete(key.fails(driveId)), cacheDelete(key.backoff(driveId))])
}

/** One run for one Drive; then continue an unfinished scan elsewhere, or open push once it is done. Never throws. */
export async function runSync(driveId: string, budgetMs = RUN_BUDGET_MS): Promise<void> {
  try {
    const before = await scanState(driveId)
    const ran = await performIncrementalSync(driveId, budgetMs)
    if (!ran) return // another run holds the lease and carries on itself
    await clearFailures(driveId)
    const after = await scanState(driveId)
    if (!after) return
    if (!unfinished(after)) await openPushIfMissing(driveId)
    else if (madeProgress(before, after)) await continueInFreshInvocation(driveId)
  } catch (err) {
    log.error('Drive sync run failed', { driveId, err: errText(err) })
    await recordFailure(driveId).catch((e: unknown) => log.warn('Recording a sync failure failed', { driveId, err: errText(e) }))
  }
}

/** Runs Drives one after another inside this invocation's budget; the ones that do not get a turn continue elsewhere. */
async function runQueue(driveIds: string[]): Promise<void> {
  const deadline = Date.now() + RUN_BUDGET_MS
  const later: string[] = []
  for (const id of driveIds) {
    const left = deadline - Date.now()
    if (left < MIN_RUN_MS) later.push(id)
    else await runSync(id, left)
  }
  await Promise.all(later.map((id) => continueInFreshInvocation(id)))
}

// ---------- Requests ----------

type DriveSyncRow = { id: string; status: string; lastSyncedAt: Date | null; syncStatus: string | null; lockedUntil: Date | null }

/** Whether a Drive may start now; force (the button) skips staleness and the 2 min kick gap but keeps a 20 s minimum. */
function mayStart(r: DriveSyncRow, kickedAt: string | null, backedOff: boolean, force: boolean, now: number): boolean {
  if (r.status !== 'active' || (r.lockedUntil && r.lockedUntil.getTime() > now)) return false
  if (kickedAt && now - Number(kickedAt) < FORCE_MIN_GAP_MS) return false
  if (force) return true
  if (kickedAt || backedOff) return false
  const fresh = r.syncStatus !== 'initial' && r.lastSyncedAt !== null && now - r.lastSyncedAt.getTime() < SYNC_STALE_MS
  return !fresh
}

/** A kick starts a new continuation chain, at most once per 10 min per Drive (so the button cannot lift the cap). */
async function markStarted(id: string): Promise<void> {
  await cacheSet(key.kick(id), String(Date.now()), KICK_TTL_SECONDS)
  if (await cacheGet(key.chainReset(id))) return
  await cacheDelete(key.chain(id))
  await cacheSet(key.chainReset(id), '1', CHAIN_RESET_TTL_SECONDS)
}

/** Schedules a sync (after()) for each active, unleased Drive that is stale, not kicked recently and not backing off. */
export async function requestSync(driveIds: string[], opts: { force?: boolean } = {}): Promise<SyncRequestResult> {
  const ids = [...new Set(driveIds)]
  if (ids.length === 0) return { started: [], skipped: [] }
  const rows = await db
    .select({ id: driveAccounts.id, status: driveAccounts.status, lastSyncedAt: driveAccounts.lastSyncedAt, syncStatus: syncState.status, lockedUntil: syncState.lockedUntil })
    .from(driveAccounts)
    .leftJoin(syncState, eq(syncState.driveAccountId, driveAccounts.id))
    .where(inArray(driveAccounts.id, ids))
  const [kicks, backoffs] = await Promise.all([Promise.all(rows.map((r) => cacheGet(key.kick(r.id)))), Promise.all(rows.map((r) => cacheGet(key.backoff(r.id))))])
  const now = Date.now()
  const started = rows.filter((r, i) => mayStart(r, kicks[i], backoffs[i] !== null, opts.force === true, now)).map((r) => r.id)
  for (const id of started) await markStarted(id)
  if (started.length > 0) await deferWork('sync', () => runQueue(started))
  return { started, skipped: ids.filter((id) => !started.includes(id)) }
}

/** Drives the user can see; with driveId only that one (404 when not visible). */
export async function requestSyncForUser(user: UserRow, input: { driveId?: string }, opts: { force?: boolean } = {}): Promise<SyncRequestResult> {
  const visible = await accessibleDriveIds(user)
  if (input.driveId && !visible.includes(input.driveId)) throw new AppError('NOT_FOUND', 'Drive not found')
  return requestSync(input.driveId ? [input.driveId] : visible, opts)
}

/**
 * For read routes and server components: kicks in after() so the page answers first; failures are only logged.
 * Drives kicked recently are dropped by their TTL key before any other query.
 */
export function kickSync(driveIds: () => Promise<string[]> | string[]): Promise<void> {
  return deferWork('sync-kick', async () => {
    try {
      const ids = await driveIds()
      const kicked = await Promise.all(ids.map((id) => cacheGet(key.kick(id))))
      const due = ids.filter((_, i) => !kicked[i])
      if (due.length > 0) await requestSync(due)
    } catch (err) {
      log.error('Sync kick failed', { err: errText(err) })
    }
  })
}

/** Daily catch-up: Drives whose scan is still unfinished (and not failing) continue in fresh invocations. */
export async function continueUnfinishedScans(): Promise<number> {
  const rows = await db
    .select({ id: syncState.driveAccountId })
    .from(syncState)
    .innerJoin(driveAccounts, eq(driveAccounts.id, syncState.driveAccountId))
    .where(and(eq(driveAccounts.status, 'active'), isNull(syncState.error), or(isNotNull(syncState.scanPageToken), eq(syncState.status, 'initial'))))
  await Promise.all(rows.map((r) => continueInFreshInvocation(r.id)))
  return rows.length
}
