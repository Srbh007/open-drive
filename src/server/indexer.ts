// Purpose: turn Google Drive file metadata into index rows and keep the index + event log in step (prd F4, F15, F17).
import 'server-only'
import { deferWork } from '@/server/defer'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { db } from '@/server/db'
import { files } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import { fetchWithToken, COMMON_FIELDS } from '@/server/google/drive'
import type { GoogleFile } from '@/server/google/changes'
import { recordEvents, type EventInput } from '@/server/services/events'

export type FileRow = typeof files.$inferSelect
export type FileInsert = typeof files.$inferInsert

const FOLDER_MIME = 'application/vnd.google-apps.folder'
// <POST-ID>_<platform>_<n>.<ext>, e.g. P-0142_ig_1.mp4 → P-0142 (prd F20).
const POST_ID_PATTERN = /^([A-Za-z]{1,6}-\d{1,8})_[A-Za-z0-9-]+_\d+\.[A-Za-z0-9]+$/

export function parsePostId(name: string): string | null {
  const match = POST_ID_PATTERN.exec(name)
  return match ? match[1].toUpperCase() : null
}

function toInt(value: string | number | undefined | null): number | null {
  if (value === undefined || value === null || value === '') return null
  const n = typeof value === 'number' ? value : parseInt(value, 10)
  return Number.isFinite(n) ? n : null
}

/** Pure mapping from a Google file to an index row (no title: that is ours, never Google's). */
export function parseGoogleFile(file: GoogleFile, driveAccountId: string): FileInsert {
  const isFolder = file.mimeType === FOLDER_MIME
  return {
    driveAccountId,
    providerFileId: file.id,
    parentProviderId: file.parents?.[0] ?? null,
    name: file.name,
    mimeType: file.mimeType,
    isFolder,
    size: toInt(file.size) ?? 0,
    hasThumbnail: file.hasThumbnail ?? false,
    webViewLink: file.webViewLink ?? null,
    width: toInt(file.imageMediaMetadata?.width) ?? toInt(file.videoMediaMetadata?.width),
    height: toInt(file.imageMediaMetadata?.height) ?? toInt(file.videoMediaMetadata?.height),
    durationMs: toInt(file.videoMediaMetadata?.durationMillis),
    modifiedAt: file.modifiedTime ? new Date(file.modifiedTime) : new Date(),
    createdAt: file.createdTime ? new Date(file.createdTime) : null,
    trashed: file.trashed ?? false,
    version: file.version ?? file.modifiedTime ?? null,
    checksumSha256: file.sha256Checksum ?? null,
    checksumMd5: file.md5Checksum ?? null,
    description: file.description ?? null,
    postId: isFolder ? null : parsePostId(file.name),
  }
}

const UPSERT_SET = {
  parentProviderId: sql`excluded.parent_provider_id`,
  name: sql`excluded.name`,
  mimeType: sql`excluded.mime_type`,
  isFolder: sql`excluded.is_folder`,
  size: sql`excluded.size`,
  hasThumbnail: sql`excluded.has_thumbnail`,
  webViewLink: sql`excluded.web_view_link`,
  width: sql`excluded.width`,
  height: sql`excluded.height`,
  durationMs: sql`excluded.duration_ms`,
  modifiedAt: sql`excluded.modified_at`,
  createdAt: sql`excluded.created_at`,
  trashed: sql`excluded.trashed`,
  version: sql`excluded.version`,
  checksumSha256: sql`excluded.checksum_sha256`,
  checksumMd5: sql`excluded.checksum_md5`,
  description: sql`excluded.description`,
  postId: sql`excluded.post_id`,
}

/**
 * Upserts rows and records created/updated/deleted events for real changes only
 * (a row whose Drive version did not move produces no event).
 */
/** `deferEvents`: portal edits record their change events after the response (see defer.ts); sync stays inline. */
export async function upsertIndexRows(values: FileInsert[], extra: { title?: string | null; silent?: boolean; deferEvents?: boolean } = {}): Promise<FileRow[]> {
  if (values.length === 0) return []
  const driveId = values[0].driveAccountId
  const before = await db
    .select({ providerFileId: files.providerFileId, version: files.version, trashed: files.trashed, parentProviderId: files.parentProviderId })
    .from(files)
    .where(and(eq(files.driveAccountId, driveId), inArray(files.providerFileId, values.map((v) => v.providerFileId))))
  const previous = new Map(before.map((b) => [b.providerFileId, b]))

  const title = extra.title?.trim()
  const rows = await db
    .insert(files)
    .values(title ? values.map((v) => ({ ...v, title })) : values)
    .onConflictDoUpdate({ target: [files.driveAccountId, files.providerFileId], set: title ? { ...UPSERT_SET, title } : UPSERT_SET })
    .returning()
  // The first scan of a newly connected Drive indexes existing files; those are not "new" events.
  if (extra.silent) return rows

  const events: EventInput[] = []
  for (const row of rows) {
    const old = previous.get(row.providerFileId)
    if (!old) {
      if (!row.trashed) events.push({ row, type: 'created' })
    } else if (row.trashed && !old.trashed) {
      events.push({ row, type: 'deleted' })
    } else if (!row.trashed && old.trashed) {
      events.push({ row, type: 'created' }) // restored from trash
    } else if (!row.trashed && (old.version !== row.version || old.parentProviderId !== row.parentProviderId || title)) {
      events.push({ row, type: 'updated', prevParentProviderId: old.parentProviderId })
    }
  }
  if (extra.deferEvents) await deferWork('index-events', () => recordEvents(events))
  else await recordEvents(events)
  return rows
}

/** Removes rows Google reports as gone, recording a deleted event for each. */
export async function removeIndexRows(driveAccountId: string, providerFileIds: string[]): Promise<void> {
  if (providerFileIds.length === 0) return
  const where = and(eq(files.driveAccountId, driveAccountId), inArray(files.providerFileId, providerFileIds))
  const gone = await db.select().from(files).where(where)
  await recordEvents(gone.filter((r) => !r.trashed).map((row) => ({ row, type: 'deleted' as const })))
  await db.delete(files).where(where)
}

/** Reads one file's metadata from Google without touching the index. */
export async function fetchDriveFile(driveAccountId: string, providerFileId: string): Promise<GoogleFile> {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(providerFileId)}`)
  url.searchParams.set('fields', COMMON_FIELDS)
  url.searchParams.set('supportsAllDrives', 'true')
  const res = await fetchWithToken(driveAccountId, url.toString())
  if (!res.ok) throw new AppError('UPSTREAM_ERROR', 'Could not read the file from Google Drive')
  return (await res.json()) as GoogleFile // shape fixed by the fields parameter
}

/** Reads one file from Google (never trusting the caller's metadata) and indexes it. */
export async function indexDriveFile(driveAccountId: string, providerFileId: string, title?: string | null, google?: GoogleFile): Promise<FileRow> {
  const meta = google ?? (await fetchDriveFile(driveAccountId, providerFileId))
  const [row] = await upsertIndexRows([parseGoogleFile(meta, driveAccountId)], { title })
  if (!row) throw new AppError('UPSTREAM_ERROR', 'Could not index the file')
  return row
}
