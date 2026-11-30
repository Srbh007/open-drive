// Purpose: Google Drive push notifications (changes.watch) so direct Drive edits sync within ~1 minute (prd F21).
import 'server-only'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, lt } from 'drizzle-orm'
import { env } from '@/env'
import { db } from '@/server/db'
import { driveAccounts, driveWatchChannels, syncState } from '@/server/db/schema'
import { fetchWithToken } from '@/server/google/drive'
import { log } from '@/server/log'

const RENEW_BEFORE_MS = 24 * 60 * 60 * 1000
const CHANNEL_TTL_MS = 6 * 24 * 60 * 60 * 1000 // Google caps changes.watch channels at about a week

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

async function stopChannel(driveAccountId: string, channelId: string, resourceId: string): Promise<void> {
  const res = await fetchWithToken(driveAccountId, 'https://www.googleapis.com/drive/v3/channels/stop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: channelId, resourceId }),
  })
  if (!res.ok && res.status !== 404) log.warn('Stopping push channel failed', { driveAccountId, status: res.status })
}

/** Opens a new channel from the Drive's current page token, then stops the old one. */
async function openChannel(driveAccountId: string, pageToken: string): Promise<void> {
  const channelId = crypto.randomUUID()
  const token = randomBytes(24).toString('hex')
  const url = new URL('https://www.googleapis.com/drive/v3/changes/watch')
  url.searchParams.set('pageToken', pageToken)
  url.searchParams.set('includeRemoved', 'true')
  const res = await fetchWithToken(driveAccountId, url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: channelId, type: 'web_hook', address: `${env.NEXT_PUBLIC_APP_URL}/api/v1/google/push`, token, expiration: Date.now() + CHANNEL_TTL_MS }),
  })
  if (!res.ok) throw new Error(`changes.watch failed with ${res.status}`)
  const body = (await res.json()) as { resourceId: string; expiration?: string } // Drive channel resource
  const [old] = await db.select().from(driveWatchChannels).where(eq(driveWatchChannels.driveAccountId, driveAccountId)).limit(1)
  const values = { channelId, resourceId: body.resourceId, tokenHash: hashToken(token), expiresAt: new Date(Number(body.expiration ?? Date.now() + CHANNEL_TTL_MS)) }
  await db.insert(driveWatchChannels).values({ driveAccountId, ...values }).onConflictDoUpdate({ target: driveWatchChannels.driveAccountId, set: values })
  if (old) await stopChannel(driveAccountId, old.channelId, old.resourceId)
}

type ChannelRow = { id: string; pageToken: string | null; expiresAt: Date | null }

function channelRows(driveAccountId?: string) {
  return db
    .select({ id: driveAccounts.id, pageToken: syncState.pageToken, expiresAt: driveWatchChannels.expiresAt })
    .from(driveAccounts)
    .innerJoin(syncState, eq(syncState.driveAccountId, driveAccounts.id))
    .leftJoin(driveWatchChannels, eq(driveWatchChannels.driveAccountId, driveAccounts.id))
    .where(driveAccountId ? and(eq(driveAccounts.status, 'active'), eq(driveAccounts.id, driveAccountId)) : eq(driveAccounts.status, 'active'))
}

/** Opens (or renews) one Drive's channel when it is fully scanned and has none or one expiring within a day. Never throws. */
async function renewOne(row: ChannelRow): Promise<'renewed' | 'skipped' | 'failed'> {
  if (!row.pageToken) return 'skipped' // initial scan still running
  if (row.expiresAt && row.expiresAt.getTime() - Date.now() > RENEW_BEFORE_MS) return 'skipped'
  try {
    await openChannel(row.id, row.pageToken)
    return 'renewed'
  } catch (err) {
    log.error('Opening push channel failed', { driveId: row.id, err: err instanceof Error ? err.message : String(err) })
    return 'failed'
  }
}

/** One Drive, right after its first scan (OD-138): same rules as the daily renewal. */
export async function ensureWatchChannel(driveAccountId: string): Promise<'renewed' | 'skipped' | 'failed'> {
  if (!env.NEXT_PUBLIC_APP_URL.startsWith('https://')) return 'skipped'
  const [row] = await channelRows(driveAccountId).limit(1)
  return row ? renewOne(row) : 'skipped'
}

/** Cron: every active, fully scanned Drive gets a channel; channels expiring within a day are replaced. */
export async function renewWatchChannels() {
  if (!env.NEXT_PUBLIC_APP_URL.startsWith('https://')) return { renewed: 0, skipped: 'Push needs a public HTTPS URL' }
  const rows = await channelRows()
  let renewed = 0
  let failed = 0
  for (const row of rows) {
    const result = await renewOne(row)
    if (result === 'renewed') renewed++
    if (result === 'failed') failed++
  }
  await db.delete(driveWatchChannels).where(lt(driveWatchChannels.expiresAt, new Date()))
  return { renewed, failed }
}

/** Verifies Google's channel headers; returns the Drive to sync, or null for sync/unknown/forged pings. */
export async function handlePush(headers: Headers): Promise<string | null> {
  const channelId = headers.get('x-goog-channel-id')
  const token = headers.get('x-goog-channel-token')
  const state = headers.get('x-goog-resource-state')
  if (!channelId || !token) return null
  const [channel] = await db.select().from(driveWatchChannels).where(eq(driveWatchChannels.channelId, channelId)).limit(1)
  if (!channel) return null
  const expected = Buffer.from(channel.tokenHash, 'hex')
  const given = Buffer.from(hashToken(token), 'hex')
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  if (state === 'sync') return null // handshake sent when the channel opens
  return channel.driveAccountId
}
