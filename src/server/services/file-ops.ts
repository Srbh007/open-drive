// Purpose: write side of the explorer — rename, move, trash, new folder, batch cut/paste, Edit in Google (prd F6, F12, F13).
import 'server-only'
import { deferWork } from '@/server/defer'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { driveAccounts, files } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { Actor, UserRow } from '@/server/api/actor'
import { assertDriveAccess, assertRowAccess, loadFileForActor, userScope, type FileRow } from '@/server/access'
import { fetchWithToken, COMMON_FIELDS } from '@/server/google/drive'
import { addGoogleEditPermission } from '@/server/google/permissions'
import type { GoogleFile } from '@/server/google/changes'
import { parseGoogleFile, upsertIndexRows } from '@/server/indexer'
import { revokeLinksForFiles } from '@/server/services/share-links'
import { toFileItems } from '@/server/services/items'
import { FileNameSchema } from '@/server/upload-rules'
import { writeAudit } from '@/server/audit'

const FOLDER_MIME = 'application/vnd.google-apps.folder'
const MAX_BATCH = 100

export const PatchFileSchema = z
  .object({
    name: FileNameSchema.optional(),
    title: z.string().trim().max(500).nullable().optional(),
    moveToFolderId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => v.name !== undefined || v.title !== undefined || v.moveToFolderId !== undefined, 'Nothing to update')

export const NewFolderSchema = z.object({ driveId: z.string().uuid(), parentId: z.string().uuid().nullable().optional(), name: FileNameSchema })

export const BatchSchema = z.object({
  action: z.enum(['move', 'copy', 'trash']),
  ids: z.array(z.string().uuid()).min(1).max(MAX_BATCH),
  targetFolderId: z.string().uuid().nullable().optional(),
})

async function googlePatch(file: FileRow, body: object, params: Record<string, string> = {}): Promise<FileRow> {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.providerFileId)}`)
  url.searchParams.set('fields', COMMON_FIELDS)
  url.searchParams.set('supportsAllDrives', 'true')
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await fetchWithToken(file.driveAccountId, url.toString(), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (res.status === 404) throw new AppError('NOT_FOUND', 'File not found in Google Drive')
  if (!res.ok) throw new AppError('UPSTREAM_ERROR', 'Google Drive refused the change')
  const google = (await res.json()) as GoogleFile // shape fixed by the fields parameter
  const [row] = await upsertIndexRows([parseGoogleFile(google, file.driveAccountId)], { deferEvents: true })
  return row
}

/** Google id of the destination folder (null = Drive root) after checking write access there. */
async function destinationProviderId(actor: Actor, source: FileRow, folderId: string | null): Promise<string> {
  if (folderId === null) {
    // The Drive root needs whole-Drive edit rights; a folder grant never reaches above its folder.
    if (actor.kind === 'user') await assertDriveAccess(actor.user, source.driveAccountId, 'write')
    const [drive] = await db.select({ rootFolderId: driveAccounts.rootFolderId }).from(driveAccounts).where(eq(driveAccounts.id, source.driveAccountId)).limit(1)
    if (!drive) throw new AppError('NOT_FOUND', 'Drive not found')
    return drive.rootFolderId
  }
  const target = await loadFileForActor(actor, folderId, 'write', { folder: true })
  if (target.driveAccountId !== source.driveAccountId) throw new AppError('UNPROCESSABLE', 'Moving between Drives is not supported yet; copy the file instead')
  if (target.id === source.id) throw new AppError('UNPROCESSABLE', 'A folder cannot be moved into itself')
  return target.providerFileId
}

export async function getFileItem(actor: Actor, id: string) {
  const row = await loadFileForActor(actor, id, 'read')
  const [item] = await toFileItems([row])
  return item
}

export async function patchFile(user: UserRow, id: string, input: z.infer<typeof PatchFileSchema>) {
  const actor: Actor = { kind: 'user', user }
  let row = await loadFileForActor(actor, id, 'write')
  if (input.title !== undefined) {
    ;[row] = await db.update(files).set({ title: input.title || null }).where(eq(files.id, id)).returning()
  }
  if (input.name !== undefined || input.moveToFolderId !== undefined) {
    const params: Record<string, string> = {}
    if (input.moveToFolderId !== undefined) {
      params.addParents = await destinationProviderId(actor, row, input.moveToFolderId)
      if (row.parentProviderId) params.removeParents = row.parentProviderId
    }
    row = await googlePatch(row, input.name ? { name: input.name } : {}, params)
  }
  await deferWork('audit', () => writeAudit('file.update', id, user.id))
  const [item] = await toFileItems([row])
  return item
}

/** Moves to Google's trash (recoverable there) and turns off the file's public links. */
export async function trashFiles(user: UserRow, ids: string[]) {
  const actor: Actor = { kind: 'user', user }
  const rows = await Promise.all(ids.map((id) => loadFileForActor(actor, id, 'write')))
  for (const row of rows) await googlePatch(row, { trashed: true })
  await revokeLinksForFiles(ids)
  await deferWork('audit', () => writeAudit('file.trash', ids.join(','), user.id))
  return { ids }
}

/** Undo for Delete: restores from Google's trash. */
export async function restoreFiles(user: UserRow, ids: string[]) {
  const rows = await db.select().from(files).where(and(inArray(files.id, ids), eq(files.trashed, true)))
  const scope = await userScope(user)
  for (const row of rows) {
    await assertRowAccess(user, row, 'write', scope)
    await googlePatch(row, { trashed: false }) // the indexer records the restore as one "created" event
  }
  return { ids: rows.map((r) => r.id) }
}

export async function moveFiles(user: UserRow, ids: string[], targetFolderId: string | null) {
  const actor: Actor = { kind: 'user', user }
  const moved: string[] = []
  for (const id of ids) {
    const row = await loadFileForActor(actor, id, 'write')
    const dest = await destinationProviderId(actor, row, targetFolderId)
    if (dest === row.parentProviderId) continue
    await googlePatch(row, {}, { addParents: dest, ...(row.parentProviderId ? { removeParents: row.parentProviderId } : {}) })
    moved.push(id)
  }
  await deferWork('audit', () => writeAudit('file.move', moved.join(','), user.id))
  return { ids: moved }
}

/** Copy → Paste inside one Drive using Google's files.copy (Google cannot copy folders). */
export async function copyFiles(user: UserRow, ids: string[], targetFolderId: string | null) {
  const actor: Actor = { kind: 'user', user }
  const copied: string[] = []
  for (const id of ids) {
    const row = await loadFileForActor(actor, id, 'read')
    if (row.isFolder) throw new AppError('UNPROCESSABLE', 'Folders cannot be copied yet; copy the files inside instead')
    // Write is checked on the destination (below); reading the source is enough to copy it.
    const dest = await destinationProviderId(actor, row, targetFolderId)
    const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(row.providerFileId)}/copy`)
    url.searchParams.set('fields', COMMON_FIELDS)
    url.searchParams.set('supportsAllDrives', 'true')
    const name = dest === row.parentProviderId ? `Copy of ${row.name}` : row.name
    const res = await fetchWithToken(row.driveAccountId, url.toString(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, parents: [dest] }) })
    if (!res.ok) throw new AppError('UPSTREAM_ERROR', 'Google Drive could not copy the file')
    const google = (await res.json()) as GoogleFile // shape fixed by the fields parameter
    const [created] = await upsertIndexRows([parseGoogleFile(google, row.driveAccountId)])
    copied.push(created.id)
  }
  await writeAudit('file.copy', copied.join(','), user.id)
  return { ids: copied }
}

export async function runBatch(user: UserRow, input: z.infer<typeof BatchSchema>) {
  if (input.action === 'trash') return trashFiles(user, input.ids)
  if (input.targetFolderId === undefined) throw new AppError('VALIDATION', 'targetFolderId is required for move and copy (null = Drive root)')
  return input.action === 'copy' ? copyFiles(user, input.ids, input.targetFolderId) : moveFiles(user, input.ids, input.targetFolderId)
}

export async function createFolder(user: UserRow, input: z.infer<typeof NewFolderSchema>) {
  const actor: Actor = { kind: 'user', user }
  if (!input.parentId) await assertDriveAccess(user, input.driveId, 'write') // a new top-level folder needs the whole Drive
  let parentProviderId: string
  if (input.parentId) {
    const parent = await loadFileForActor(actor, input.parentId, 'write', { folder: true })
    if (parent.driveAccountId !== input.driveId) throw new AppError('NOT_FOUND', 'Folder not found in this Drive')
    parentProviderId = parent.providerFileId
  } else {
    const [drive] = await db.select({ rootFolderId: driveAccounts.rootFolderId }).from(driveAccounts).where(eq(driveAccounts.id, input.driveId)).limit(1)
    if (!drive) throw new AppError('NOT_FOUND', 'Drive not found')
    parentProviderId = drive.rootFolderId
  }
  return createFolderIn(input.driveId, parentProviderId, input.name, user.id)
}

export async function createFolderIn(driveAccountId: string, parentProviderId: string, name: string, userId?: string) {
  const url = new URL('https://www.googleapis.com/drive/v3/files')
  url.searchParams.set('fields', COMMON_FIELDS)
  url.searchParams.set('supportsAllDrives', 'true')
  const res = await fetchWithToken(driveAccountId, url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentProviderId] }),
  })
  if (!res.ok) throw new AppError('UPSTREAM_ERROR', 'Google Drive could not create the folder')
  const google = (await res.json()) as GoogleFile // shape fixed by the fields parameter
  const [row] = await upsertIndexRows([parseGoogleFile(google, driveAccountId)], { deferEvents: true })
  await deferWork('audit', () => writeAudit('folder.create', row.id, userId))
  const [item] = await toFileItems([row])
  return item
}

/** Gives the user's login email writer access (no notification) and returns Google's editor URL. */
export async function openInGoogle(user: UserRow, id: string) {
  const row = await loadFileForActor({ kind: 'user', user }, id, 'write', { folder: false })
  await addGoogleEditPermission(row.driveAccountId, row.providerFileId, user.email)
  if (!row.webViewLink) throw new AppError('UPSTREAM_ERROR', 'Google did not provide an editor link for this file')
  await writeAudit('file.google_edit', id, user.id)
  return { url: row.webViewLink }
}
