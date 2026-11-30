// Purpose: every upload path — browser direct to Google, guest edit links, and API (small + relayed chunks) (prd F7, F8, F19).
import 'server-only'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { driveAccounts, files, uploadSessions } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { Actor, UserRow } from '@/server/api/actor'
import { assertDriveAccess, assertRowAccess, loadFileForActor, userScope, type FileRow } from '@/server/access'
import { createResumableSession, putChunk } from '@/server/google/upload'
import { getAccessToken } from '@/server/google/tokens'
import { fetchDriveFile, indexDriveFile } from '@/server/indexer'
import { assertUploadAllowed, FileNameSchema, parseUploadInput } from '@/server/upload-rules'
import { encrypt, decrypt } from '@/server/crypto'
import { writeAudit } from '@/server/audit'
import { createShareLink } from '@/server/services/share-links'
import { toFileItems } from '@/server/services/items'
import { toApiFiles } from '@/server/services/api-files'
import { releaseReservation } from '@/server/services/placement'
import { log } from '@/server/log'

/** 4 MiB: a multiple of Google's 256 KiB chunk unit and under Vercel's 4.5 MB body limit. */
export const RELAY_CHUNK_BYTES = 4 * 1024 * 1024
export const SMALL_UPLOAD_MAX_BYTES = 4 * 1024 * 1024
const SESSION_TTL_MS = 24 * 60 * 60 * 1000

async function activeDrive(driveAccountId: string, size: number) {
  const [drive] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, driveAccountId)).limit(1)
  if (!drive) throw new AppError('NOT_FOUND', 'Drive not found')
  if (drive.status !== 'active') throw new AppError('CONFLICT', 'This Drive needs to be reconnected')
  if (drive.quotaTotal !== null && drive.quotaUsed + size > drive.quotaTotal) throw new AppError('CONFLICT', 'Not enough free space in this Drive')
  return drive
}

// ---------- Browser direct uploads (portal) ----------

export const DirectSessionSchema = z.object({
  driveAccountId: z.string().uuid(),
  folderId: z.string().uuid().optional(),
  replaceFileId: z.string().uuid().optional(),
  name: z.string(),
  mimeType: z.string().optional(),
  size: z.number(),
})

/** Resolves our ids to Google ids on the server; the browser never sends Google ids. */
export async function createDirectSession(user: UserRow, body: z.infer<typeof DirectSessionSchema>) {
  // Into a folder: edit rights there (Drive or folder grant). Into the Drive root: whole-Drive edit rights.
  if (!body.folderId && !body.replaceFileId) await assertDriveAccess(user, body.driveAccountId, 'write')
  const input = await parseUploadInput(body, false)
  const drive = await activeDrive(body.driveAccountId, input.size)
  const actor: Actor = { kind: 'user', user }
  const parent = body.folderId ? await loadFileForActor(actor, body.folderId, 'write', { folder: true }) : null
  if (parent && parent.driveAccountId !== drive.id) throw new AppError('NOT_FOUND', 'Folder not found in this Drive')
  const replace = body.replaceFileId ? await loadFileForActor(actor, body.replaceFileId, 'write', { folder: false }) : null
  if (replace && replace.driveAccountId !== drive.id) throw new AppError('NOT_FOUND', 'File not found in this Drive')

  const sessionUrl = await createResumableSession({
    accessToken: await getAccessToken(drive.id),
    name: input.name,
    mimeType: input.mimeType,
    size: input.size,
    parentId: parent?.providerFileId ?? drive.rootFolderId,
    replaceFileId: replace?.providerFileId,
  })
  return { sessionUrl }
}

export const DirectCompleteSchema = z.object({
  driveAccountId: z.string().uuid(),
  // The id Google returned to the browser at the end of the upload; the file is re-read from Google.
  providerFileId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/),
  title: z.string().trim().max(500).optional(),
  // OD-137: the upload plan this file belongs to; its reserved space is released once the file is indexed.
  placementId: z.string().uuid().optional(),
})

/** True when the user can write somewhere in this Drive: whole-Drive edit rights or an edit grant on one of its folders. */
async function canWriteInDrive(user: UserRow, driveAccountId: string): Promise<boolean> {
  const scope = await userScope(user)
  if (scope.all || scope.drives.get(driveAccountId) === true) return true
  return scope.folders.some((g) => g.driveId === driveAccountId && g.canEdit)
}

export async function completeDirect(user: UserRow, body: z.infer<typeof DirectCompleteSchema>) {
  // Before any Google call: a caller with no edit rights anywhere in this Drive must not be able to probe Google file ids on it.
  if (!(await canWriteInDrive(user, body.driveAccountId))) throw new AppError('FORBIDDEN', 'Edit rights required')
  // Check where Google put the file BEFORE indexing it: the user needs edit rights on that folder.
  const google = await fetchDriveFile(body.driveAccountId, body.providerFileId)
  const parentId = google.parents?.[0]
  const [parent] = parentId
    ? await db.select().from(files).where(and(eq(files.driveAccountId, body.driveAccountId), eq(files.providerFileId, parentId))).limit(1)
    : []
  if (parent) await assertRowAccess(user, parent, 'write')
  else await assertDriveAccess(user, body.driveAccountId, 'write')
  const row = await indexDriveFile(body.driveAccountId, body.providerFileId, body.title, google)
  await writeAudit('upload', row.id, user.id)
  if (body.placementId) {
    try {
      await releaseReservation(user, body.placementId, body.driveAccountId, row.size) // what Google reports, not what the browser claims
    } catch (err) {
      // Why: the file is already in Google and indexed; a stuck reservation only expires later, so never fail the upload.
      log.warn('Releasing upload reservation failed', { placementId: body.placementId, err: err instanceof Error ? err.message : String(err) })
    }
  }
  const link = await createShareLink(user, { fileId: row.id })
  const image = row.mimeType.startsWith('image/') ? await createShareLink(user, { fileId: row.id, kind: 'image' }) : null
  const raw = await createShareLink(user, { fileId: row.id, kind: 'raw' })
  const [file] = await toFileItems([row])
  return { file, linkSlug: link.slug, linkUrl: link.url, imageLinkSlug: image?.slug ?? null, imageLinkUrl: image?.url ?? null, rawLinkUrl: raw.url, defaultKind: link.kind }
}

// ---------- Guest uploads through an edit link ----------

/** A folder link uploads into that folder; a file link replaces that file's content. */
export async function createLinkUploadSession(target: FileRow, body: unknown) {
  const input = await parseUploadInput(body, true)
  await activeDrive(target.driveAccountId, input.size)
  const sessionUrl = await createResumableSession({
    accessToken: await getAccessToken(target.driveAccountId),
    name: target.isFolder ? input.name : target.name,
    mimeType: input.mimeType,
    size: input.size,
    parentId: target.isFolder ? target.providerFileId : (target.parentProviderId ?? target.providerFileId),
    replaceFileId: target.isFolder ? undefined : target.providerFileId,
  })
  return { sessionUrl }
}

/** Indexes a guest upload only if it is the linked file or a direct child of the linked folder. */
export async function completeLinkUpload(target: FileRow, providerFileId: string) {
  if (!target.isFolder && providerFileId !== target.providerFileId) throw new AppError('FORBIDDEN', 'File does not belong to this link')
  // Check the parent BEFORE indexing, so a guest cannot pull arbitrary Drive files into the index.
  const google = await fetchDriveFile(target.driveAccountId, providerFileId)
  if (target.isFolder && google.parents?.[0] !== target.providerFileId) throw new AppError('FORBIDDEN', 'File does not belong to this link')
  return indexDriveFile(target.driveAccountId, providerFileId, null, google)
}

// ---------- API uploads (keys or sessions) ----------

export const RelaySessionSchema = z.object({
  folderId: z.string().uuid(),
  name: FileNameSchema,
  mimeType: z.string().trim().min(1).max(255).default('application/octet-stream'),
  sizeBytes: z.number().int().positive(),
})

function creatorOf(actor: Actor) {
  return { createdByUser: actor.kind === 'user' ? actor.user.id : null, createdByKey: actor.kind === 'key' ? actor.key.id : null }
}

export async function createRelaySession(actor: Actor, input: z.infer<typeof RelaySessionSchema>) {
  const folder = await loadFileForActor(actor, input.folderId, 'write', { folder: true })
  await assertUploadAllowed(input.name, input.sizeBytes, true)
  await activeDrive(folder.driveAccountId, input.sizeBytes)
  const sessionUrl = await createResumableSession({
    accessToken: await getAccessToken(folder.driveAccountId),
    name: input.name,
    mimeType: input.mimeType,
    size: input.sizeBytes,
    parentId: folder.providerFileId,
    forBrowser: false,
  })
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
  const [row] = await db
    .insert(uploadSessions)
    .values({ driveAccountId: folder.driveAccountId, folderId: folder.id, parentProviderId: folder.providerFileId, name: input.name, mimeType: input.mimeType, sizeBytes: input.sizeBytes, sessionUrlEnc: encrypt(sessionUrl), expiresAt, ...creatorOf(actor) })
    .returning({ id: uploadSessions.id })
  return { uploadId: row.id, chunkSize: RELAY_CHUNK_BYTES, expiresAt: expiresAt.toISOString() }
}

async function ownedSession(actor: Actor, id: string) {
  const owner = actor.kind === 'user' ? eq(uploadSessions.createdByUser, actor.user.id) : eq(uploadSessions.createdByKey, actor.key.id)
  const [row] = await db.select().from(uploadSessions).where(and(eq(uploadSessions.id, id), owner)).limit(1)
  if (!row) throw new AppError('NOT_FOUND', 'Upload not found')
  if (row.state === 'open' && row.expiresAt < new Date()) {
    await db.update(uploadSessions).set({ state: 'expired' }).where(eq(uploadSessions.id, id))
    throw new AppError('GONE', 'This upload expired; start a new one')
  }
  return row
}

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/

/** Relays one chunk; chunks must arrive in order and match Google's received offset. */
export async function putRelayChunk(actor: Actor, id: string, contentRange: string | null, body: ArrayBuffer) {
  const session = await ownedSession(actor, id)
  if (session.state !== 'open') throw new AppError('CONFLICT', `This upload is ${session.state}`)
  const match = contentRange ? CONTENT_RANGE.exec(contentRange) : null
  if (!match) throw new AppError('VALIDATION', 'Content-Range must be "bytes start-end/total"')
  const [start, end, total] = match.slice(1).map(Number)
  if (total !== session.sizeBytes) throw new AppError('VALIDATION', 'Total size does not match the upload')
  if (start !== session.receivedBytes) throw new AppError('CONFLICT', `Expected the chunk starting at byte ${session.receivedBytes}`)
  if (end - start + 1 !== body.byteLength || body.byteLength > RELAY_CHUNK_BYTES) throw new AppError('VALIDATION', 'Chunk size does not match Content-Range or exceeds 4 MiB')
  const isLast = end + 1 === total
  if (!isLast && body.byteLength % (256 * 1024) !== 0) throw new AppError('VALIDATION', 'Every chunk except the last must be a multiple of 256 KiB')

  const result = await putChunk(decrypt(session.sessionUrlEnc), body, start, total)
  if (!result.complete) {
    await db.update(uploadSessions).set({ receivedBytes: result.receivedBytes }).where(eq(uploadSessions.id, id))
    return { receivedBytes: result.receivedBytes, complete: false }
  }
  const row = await indexDriveFile(session.driveAccountId, result.providerFileId)
  await db.update(uploadSessions).set({ receivedBytes: total, state: 'complete', fileId: row.id }).where(eq(uploadSessions.id, id))
  return { receivedBytes: total, complete: true }
}

export async function completeRelay(actor: Actor, id: string, title?: string) {
  const session = await ownedSession(actor, id)
  if (session.state !== 'complete' || !session.fileId) throw new AppError('CONFLICT', 'Send every chunk before completing the upload')
  const [row] = await db.select().from(files).where(eq(files.id, session.fileId)).limit(1)
  if (!row) throw new AppError('NOT_FOUND', 'Uploaded file not found')
  if (title) await db.update(files).set({ title }).where(eq(files.id, row.id))
  await writeAudit('upload.api', row.id, actor.kind === 'user' ? actor.user.id : undefined)
  const [file] = await toApiFiles([{ ...row, title: title ?? row.title }])
  return file
}

/** Single-request upload for files ≤ 4 MB (multipart form field `file`). */
export async function uploadSmallFile(actor: Actor, folderId: string, form: FormData) {
  const file = form.get('file')
  if (!(file instanceof File)) throw new AppError('VALIDATION', 'Send the file in a multipart field named "file"')
  if (file.size > SMALL_UPLOAD_MAX_BYTES) throw new AppError('TOO_LARGE', 'Files over 4 MB must use POST /api/v1/uploads')
  const nameField = form.get('name')
  const name = FileNameSchema.parse(typeof nameField === 'string' && nameField ? nameField : file.name)
  const session = await createRelaySession(actor, { folderId, name, mimeType: file.type || 'application/octet-stream', sizeBytes: file.size })
  await putRelayChunk(actor, session.uploadId, `bytes 0-${file.size - 1}/${file.size}`, await file.arrayBuffer())
  return completeRelay(actor, session.uploadId)
}
