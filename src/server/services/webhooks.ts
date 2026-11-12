// Purpose: webhook subscriptions, fan-out of file events, and signed delivery with retries for 24 h (prd F18).
import 'server-only'
import { after } from 'next/server'
import { createHmac, randomBytes } from 'node:crypto'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { queryRows } from '@/server/db/rows'
import { apiKeys, fileEvents, files, users, webhookDeliveries, webhooks } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { Actor } from '@/server/api/actor'
import { loadFileForActor } from '@/server/access'
import { isWithinFolders } from '@/server/folder-scope'
import { toApiFolder } from '@/server/services/api-files'
import { typeForFolder } from '@/server/services/event-scope'
import { decrypt, encrypt } from '@/server/crypto'
import { assertSafeUrl, safePost } from '@/server/ssrf'
import { writeAudit } from '@/server/audit'
import { log } from '@/server/log'

export const WEBHOOK_EVENTS = ['file.created', 'file.updated', 'file.deleted'] as const
const RETRY_MINUTES = [1, 2, 5, 15, 30, 60]
const GIVE_UP_AFTER_MS = 24 * 60 * 60 * 1000
const CLAIM_LEASE_MS = 2 * 60 * 1000
/** Stop claiming new work well before the lease ends (each send has a 10 s hard deadline). */
const WORKER_BUDGET_MS = 60 * 1000

export const CreateWebhookSchema = z.object({
  url: z.string().url().max(2000),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).default([...WEBHOOK_EVENTS]),
  folderId: z.string().uuid(),
})

type WebhookRow = typeof webhooks.$inferSelect
type EventRow = typeof fileEvents.$inferSelect

function toPublicWebhook(w: WebhookRow) {
  return { id: w.id, url: w.url, events: w.events, folderId: w.folderId, active: w.active, createdAt: w.createdAt }
}

/** The secret is returned only here; afterwards it is stored encrypted and never shown. */
export async function createWebhook(actor: Actor, input: z.infer<typeof CreateWebhookSchema>) {
  assertSafeUrl(input.url)
  await loadFileForActor(actor, input.folderId, 'read', { folder: true })
  const secret = `whsec_${randomBytes(24).toString('hex')}`
  const [row] = await db
    .insert(webhooks)
    .values({
      url: input.url,
      secretEnc: encrypt(secret),
      events: input.events,
      folderId: input.folderId,
      createdByUser: actor.kind === 'user' ? actor.user.id : null,
      createdByKey: actor.kind === 'key' ? actor.key.id : null,
    })
    .returning()
  await writeAudit('webhook.create', row.id, actor.kind === 'user' ? actor.user.id : undefined)
  return { webhook: toPublicWebhook(row), secret }
}

// Keys only see their own webhooks; admins see all.
function ownerFilter(actor: Actor) {
  return actor.kind === 'key' ? eq(webhooks.createdByKey, actor.key.id) : undefined
}

/** Webhooks with their folder path resolved, so the settings screen needs one request. */
export async function listWebhooks(actor: Actor) {
  const rows = await db.select().from(webhooks).where(ownerFilter(actor)).orderBy(desc(webhooks.createdAt))
  const folderIds = [...new Set(rows.map((r) => r.folderId))]
  const folderRows = folderIds.length > 0 ? await db.select().from(files).where(inArray(files.id, folderIds)) : []
  const paths = new Map<string, string>()
  for (const row of folderRows) paths.set(row.id, (await toApiFolder(row)).path)
  return rows.map((r) => ({ ...toPublicWebhook(r), folderPath: paths.get(r.folderId) ?? '(deleted folder)' }))
}

export async function deleteWebhook(actor: Actor, id: string) {
  const rows = await db.delete(webhooks).where(and(eq(webhooks.id, id), ownerFilter(actor))).returning({ id: webhooks.id })
  if (rows.length === 0) throw new AppError('NOT_FOUND', 'Webhook not found')
  await writeAudit('webhook.delete', id, actor.kind === 'user' ? actor.user.id : undefined)
  return { id }
}

export async function listDeliveries(actor: Actor, webhookId: string) {
  const [hook] = await db.select({ id: webhooks.id }).from(webhooks).where(and(eq(webhooks.id, webhookId), ownerFilter(actor))).limit(1)
  if (!hook) throw new AppError('NOT_FOUND', 'Webhook not found')
  return db
    .select({ id: webhookDeliveries.id, state: webhookDeliveries.state, attempts: webhookDeliveries.attempts, lastStatus: webhookDeliveries.lastStatus, lastError: webhookDeliveries.lastError, createdAt: webhookDeliveries.createdAt, deliveredAt: webhookDeliveries.deliveredAt })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, webhookId))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(100)
}

/** Queues one delivery per (matching webhook, event), typed from the webhook folder's point of view. */
export async function enqueueForEvents(events: EventRow[]): Promise<void> {
  if (events.length === 0) return
  const hooks = await db.select().from(webhooks).where(eq(webhooks.active, true))
  if (hooks.length === 0) return
  const rows: (typeof webhookDeliveries.$inferInsert)[] = []
  for (const event of events) {
    for (const hook of hooks) {
      const type = typeForFolder(event, hook.folderId)
      const name = type ? `file.${type}` : null
      if (!name || !hook.events.includes(name)) continue
      const id = crypto.randomUUID()
      rows.push({ id, webhookId: hook.id, eventId: event.id, payload: { id, event: name, occurredAt: event.at.toISOString(), data: event.data } })
    }
  }
  if (rows.length === 0) return
  await db.insert(webhookDeliveries).values(rows)
  scheduleDelivery()
}

function scheduleDelivery(): void {
  try {
    after(() => deliverDue().catch((err) => log.error('Immediate webhook delivery failed', { err: String(err) })))
  } catch (err) {
    // Outside a request (scripts/tests) there is no after(); the 1-minute cron delivers instead.
    log.info('Webhook delivery deferred to cron', { reason: String(err) })
  }
}

export function signPayload(secret: string, timestamp: number, body: string): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`
}

export function nextAttemptDelayMs(attempts: number): number {
  return RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)] * 60_000
}

type ClaimedRow = { id: string; webhook_id: string; payload: unknown; attempts: number; created_at: string | Date }

/** Claims due rows with a short lease (SKIP LOCKED) so parallel workers never double-send. */
async function claimDue(limit: number): Promise<ClaimedRow[]> {
  return queryRows<ClaimedRow>(sql`
    UPDATE webhook_deliveries SET next_attempt_at = now() + ${`${CLAIM_LEASE_MS} milliseconds`}::interval
     WHERE id IN (
       SELECT id FROM webhook_deliveries
        WHERE state = 'pending' AND next_attempt_at <= now()
        ORDER BY next_attempt_at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED)
    RETURNING id, webhook_id, payload, attempts, created_at`)
}

/**
 * A webhook stays live only while its creator could still create it: the API key is unrevoked,
 * unexpired, keeps webhooks:manage and still reaches the folder; a user creator is still an approved admin.
 */
async function creatorStillAllowed(hook: WebhookRow): Promise<boolean> {
  const [folder] = await db.select().from(files).where(and(eq(files.id, hook.folderId), eq(files.trashed, false))).limit(1)
  if (!folder) return false
  if (hook.createdByKey) {
    const [key] = await db.select().from(apiKeys).where(eq(apiKeys.id, hook.createdByKey)).limit(1)
    if (!key || key.revokedAt || (key.expiresAt && key.expiresAt <= new Date()) || !key.scopes.includes('webhooks:manage')) return false
    return isWithinFolders(folder, key.folderIds)
  }
  if (hook.createdByUser) {
    const [user] = await db.select().from(users).where(eq(users.id, hook.createdByUser)).limit(1)
    return Boolean(user && user.status === 'approved' && (user.role === 'admin' || user.role === 'owner'))
  }
  return false
}

export async function deliverDue(limit = 25): Promise<{ delivered: number; retried: number; failed: number }> {
  const started = Date.now()
  const claimed = await claimDue(limit)
  const result = { delivered: 0, retried: 0, failed: 0 }
  if (claimed.length === 0) return result
  const hooks = await db.select().from(webhooks).where(inArray(webhooks.id, [...new Set(claimed.map((c) => c.webhook_id))]))
  const byId = new Map(hooks.map((h) => [h.id, h]))
  for (const hook of hooks) {
    if (hook.active && !(await creatorStillAllowed(hook))) {
      await db.update(webhooks).set({ active: false }).where(eq(webhooks.id, hook.id))
      hook.active = false
      log.warn('Webhook deactivated: its creator lost access', { webhookId: hook.id })
    }
  }

  for (const row of claimed) {
    if (Date.now() - started > WORKER_BUDGET_MS) {
      // Hand the rest back so the next run picks them up instead of waiting for the lease.
      await db.update(webhookDeliveries).set({ nextAttemptAt: new Date() }).where(eq(webhookDeliveries.id, row.id))
      continue
    }
    const hook = byId.get(row.webhook_id)
    const attempts = row.attempts + 1
    const body = JSON.stringify(row.payload)
    let status = 0
    let error: string | null = null
    if (hook?.active) {
      try {
        const timestamp = Math.floor(Date.now() / 1000)
        const res = await safePost(hook.url, body, { 'x-opendrive-signature': signPayload(decrypt(hook.secretEnc), timestamp, body), 'x-opendrive-event-id': row.id })
        status = res.status
        if (status < 200 || status >= 300) error = `HTTP ${status}`
      } catch (err) {
        error = err instanceof Error ? err.message.slice(0, 300) : 'Delivery failed'
      }
    } else {
      error = 'Webhook removed or inactive'
    }

    if (!error) {
      await db.update(webhookDeliveries).set({ state: 'delivered', attempts, lastStatus: status, lastError: null, deliveredAt: new Date() }).where(eq(webhookDeliveries.id, row.id))
      result.delivered++
      continue
    }
    const expired = Date.now() - new Date(row.created_at).getTime() > GIVE_UP_AFTER_MS || !hook?.active
    await db
      .update(webhookDeliveries)
      .set({ state: expired ? 'failed' : 'pending', attempts, lastStatus: status || null, lastError: error, nextAttemptAt: new Date(Date.now() + nextAttemptDelayMs(attempts)) })
      .where(eq(webhookDeliveries.id, row.id))
    if (expired) result.failed++
    else result.retried++
  }
  return result
}
