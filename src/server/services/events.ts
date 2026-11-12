// Purpose: append-only file event log (created/updated/deleted) that feeds the changes API and webhooks (prd F17, F18).
import 'server-only'
import { and, asc, eq, gt, min, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { fileEvents } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { FileRow } from '@/server/access'
import { ancestorsOf } from '@/server/folder-scope'
import { toApiFiles, type ApiFile } from '@/server/services/api-files'
import { enqueueForEvents } from '@/server/services/webhooks'
import { typeForFolder, type EventType } from '@/server/services/event-scope'

export type { EventType }
/** `prevParentProviderId` is set when the file moved, so the old folder tree sees it leave. */
export type EventInput = { row: FileRow; type: EventType; prevParentProviderId?: string | null }
export type StoredEvent = typeof fileEvents.$inferSelect

async function scopeOf(driveAccountId: string, parentProviderId: string | null, cache: Map<string, string[]>): Promise<string[]> {
  const key = `${driveAccountId}:${parentProviderId ?? ''}`
  const cached = cache.get(key)
  if (cached) return cached
  const ids = (await ancestorsOf(driveAccountId, parentProviderId)).map((a) => a.id)
  cache.set(key, ids)
  return ids
}

/** Snapshots each file and its folder scope at event time; folders are not reported (files only). */
export async function recordEvents(events: EventInput[]): Promise<void> {
  const fileEventsOnly = events.filter((e) => !e.row.isFolder)
  if (fileEventsOnly.length === 0) return
  const snapshots = await toApiFiles(fileEventsOnly.map((e) => e.row))
  const cache = new Map<string, string[]>()
  const values = []
  for (const [i, e] of fileEventsOnly.entries()) {
    const moved = e.prevParentProviderId !== undefined && e.prevParentProviderId !== e.row.parentProviderId
    values.push({
      driveAccountId: e.row.driveAccountId,
      fileId: e.type === 'deleted' ? null : e.row.id,
      providerFileId: e.row.providerFileId,
      parentProviderId: e.row.parentProviderId,
      type: e.type,
      scopeIds: await scopeOf(e.row.driveAccountId, e.row.parentProviderId, cache),
      prevScopeIds: moved ? await scopeOf(e.row.driveAccountId, e.prevParentProviderId ?? null, cache) : null,
      data: snapshots[i],
    })
  }
  const inserted = await db.insert(fileEvents).values(values).returning()
  await enqueueForEvents(inserted)
}

export const ChangesQuerySchema = z.object({
  cursor: z.string().regex(/^\d{1,18}$/, 'cursor must be a number').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(100),
})

export type Change = { id: string; type: EventType; occurredAt: string; file: ApiFile }

/**
 * Events after `cursor` for files inside the folder tree, typed from the folder's point of view.
 * Without a cursor, returns the current head cursor and no changes, so a client starts from "now".
 */
export async function listChanges(folder: FileRow, q: z.infer<typeof ChangesQuerySchema>) {
  if (!q.cursor) {
    const [{ head }] = await db.select({ head: sql<string>`coalesce(max(${fileEvents.id}), 0)::text` }).from(fileEvents)
    return { changes: [] as Change[], nextCursor: head }
  }
  const cursor = Number(q.cursor)
  const [{ oldest }] = await db.select({ oldest: min(fileEvents.id) }).from(fileEvents)
  if (oldest !== null && cursor < oldest - 1) throw new AppError('GONE', 'Cursor is older than the 90-day event history; list the folder again')

  const inTree = sql`(${folder.id}::uuid = any(${fileEvents.scopeIds}) or ${folder.id}::uuid = any(coalesce(${fileEvents.prevScopeIds}, '{}'::uuid[])))`
  const rows = await db
    .select()
    .from(fileEvents)
    .where(and(eq(fileEvents.driveAccountId, folder.driveAccountId), gt(fileEvents.id, cursor), inTree))
    .orderBy(asc(fileEvents.id))
    .limit(q.limit)
  const changes: Change[] = []
  for (const r of rows) {
    const type = typeForFolder(r, folder.id)
    if (type) changes.push({ id: String(r.id), type, occurredAt: r.at.toISOString(), file: r.data as ApiFile }) // data written by recordEvents
  }
  const nextCursor = rows.length > 0 ? String(rows[rows.length - 1].id) : String(cursor)
  return { changes, nextCursor }
}
