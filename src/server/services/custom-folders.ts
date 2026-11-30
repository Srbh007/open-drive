// Purpose: custom (spread) folders — one Open Drive folder whose files live in real "part" folders on several Drives (OD-137 D1).
import 'server-only'
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { customFolderParts, customFolders, driveAccounts, files, users } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { assertDriveAccess, userScope, visibleFilesSql, type FileRow } from '@/server/access'
import { MAX_FOLDER_DEPTH } from '@/server/folder-scope'
import { queryRows } from '@/server/db/rows'
import { pageOffset } from '@/server/api/pagination'
import { paged, type Paged } from '@/server/api/response'
import { FileNameSchema } from '@/server/upload-rules'
import { writeAudit } from '@/server/audit'
import { log } from '@/server/log'
import { createFolderIn, patchFile } from '@/server/services/file-ops'
import { ItemsQuerySchema, toLocatedItems } from '@/server/services/items'
import type { CustomFolder, CustomFolderDetail, LocatedFileItem } from '@/lib/types'

export type CustomFolderRow = typeof customFolders.$inferSelect

export const CustomFolderInputSchema = z.object({ name: FileNameSchema, parentId: z.string().uuid().optional() })
export const CustomFolderPatchSchema = z.object({ name: FileNameSchema })
/** A custom folder's listing has no `parent` (the folder is the route id) and never lists folders (subfolders are custom). */
export const CustomFolderItemsQuerySchema = ItemsQuerySchema.omit({ parent: true, foldersOnly: true })

const SORT_COLUMNS = { name: files.name, modifiedAt: files.modifiedAt, size: files.size, type: files.mimeType } as const

/** Visible only to its creator and the owner role; anyone else gets 404 so ids reveal nothing. */
export async function loadCustomFolder(user: UserRow, id: string): Promise<CustomFolderRow> {
  const [row] = await db.select().from(customFolders).where(eq(customFolders.id, id)).limit(1)
  if (!row || (row.createdBy !== user.id && user.role !== 'owner')) throw new AppError('NOT_FOUND', 'Custom folder not found')
  return row
}

/** Rows → DTOs with how many Drives hold a (live) part of each, in one grouped query. */
async function toCustomFolders(rows: CustomFolderRow[]): Promise<CustomFolder[]> {
  if (rows.length === 0) return []
  const counts = await db
    .select({ id: customFolderParts.customFolderId, n: sql<number>`count(*)::int` })
    .from(customFolderParts)
    .innerJoin(files, and(eq(files.id, customFolderParts.folderId), eq(files.trashed, false)))
    .where(inArray(customFolderParts.customFolderId, rows.map((r) => r.id)))
    .groupBy(customFolderParts.customFolderId)
  const byId = new Map(counts.map((c) => [c.id, c.n]))
  return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parentId, createdAt: r.createdAt.toISOString(), driveCount: byId.get(r.id) ?? 0 }))
}

async function toCustomFolder(row: CustomFolderRow): Promise<CustomFolder> {
  const [dto] = await toCustomFolders([row])
  return dto
}

/** Root → self chain of a custom folder (one recursive query). */
async function crumbsOf(id: string): Promise<{ id: string; name: string }[]> {
  const rows = await queryRows<{ id: string; name: string; depth: number }>(sql`
    WITH RECURSIVE up AS (
      SELECT id, name, parent_id, 0 AS depth FROM custom_folders WHERE id = ${id}::uuid
      UNION ALL
      SELECT c.id, c.name, c.parent_id, up.depth + 1
        FROM custom_folders c JOIN up ON c.id = up.parent_id
       WHERE up.depth < ${MAX_FOLDER_DEPTH}
    )
    SELECT id::text AS id, name, depth FROM up
  `)
  return rows.sort((a, b) => b.depth - a.depth).map((r) => ({ id: r.id, name: r.name }))
}

/** Same-name siblings would be two folders the person cannot tell apart; names compare case-insensitively. */
function siblingWhere(createdBy: string, parentId: string | null, name: string) {
  return and(
    parentId ? eq(customFolders.parentId, parentId) : and(isNull(customFolders.parentId), eq(customFolders.createdBy, createdBy)),
    sql`lower(${customFolders.name}) = ${name.toLowerCase()}`,
  )
}

/** Transaction-scoped advisory lock (works on Supabase's transaction pooler) so parallel creates of one name serialise. */
function nameLock(createdBy: string, parentId: string | null, name: string) {
  return sql`SELECT pg_advisory_xact_lock(hashtext(${`custom-folder:${parentId ?? createdBy}:${name.toLowerCase()}`}))`
}

/**
 * Find-or-create one custom folder under a lock (the table has no unique name index). `conflict` makes an existing
 * same-name folder a 409 (explicit create); otherwise it is reused (upload paths). Only `tx` is used inside: a call to
 * the global db there would wait for a second pooled connection while holding the first (pool of 5 → deadlock).
 */
async function findOrCreate(createdBy: string, parentId: string | null, name: string, onExisting: 'conflict' | 'reuse'): Promise<{ row: CustomFolderRow; created: boolean }> {
  return db.transaction(async (tx) => {
    await tx.execute(nameLock(createdBy, parentId, name))
    const [existing] = await tx.select().from(customFolders).where(siblingWhere(createdBy, parentId, name)).limit(1)
    if (existing) {
      if (onExisting === 'conflict') throw new AppError('CONFLICT', 'A custom folder with this name already exists here')
      return { row: existing, created: false }
    }
    const [row] = await tx.insert(customFolders).values({ name, parentId, createdBy }).returning()
    return { row, created: true }
  })
}

/** A new child must stay within the folder-depth guard used everywhere else. */
async function assertRoomForChild(parentId: string): Promise<void> {
  if ((await crumbsOf(parentId)).length >= MAX_FOLDER_DEPTH) throw new AppError('UNPROCESSABLE', 'Custom folders are nested too deeply')
}

/** Top-level custom folders of the caller; the owner sees everyone's, with the creator's name to tell same names apart. */
export async function listCustomFolders(user: UserRow): Promise<CustomFolder[]> {
  const isOwner = user.role === 'owner'
  const rows = await db
    .select({ folder: customFolders, creator: users.name })
    .from(customFolders)
    .innerJoin(users, eq(users.id, customFolders.createdBy))
    .where(and(isNull(customFolders.parentId), isOwner ? undefined : eq(customFolders.createdBy, user.id)))
    .orderBy(asc(customFolders.name), asc(customFolders.id))
  const dtos = await toCustomFolders(rows.map((r) => r.folder))
  return isOwner ? dtos.map((d, i) => ({ ...d, createdByName: rows[i].creator })) : dtos
}

/** One custom folder with its subfolders and breadcrumbs, loaded side by side. */
export async function getCustomFolder(user: UserRow, id: string): Promise<CustomFolderDetail> {
  const row = await loadCustomFolder(user, id)
  const [folder, children, crumbs] = await Promise.all([
    toCustomFolder(row),
    db.select().from(customFolders).where(eq(customFolders.parentId, id)).orderBy(asc(customFolders.name), asc(customFolders.id)),
    crumbsOf(id),
  ])
  return { folder, subfolders: await toCustomFolders(children), crumbs }
}

/**
 * Creates the folder record only — part folders in Google are made on first upload to each Drive. A subfolder belongs
 * to the tree's creator, so one the owner adds inside someone's folder stays visible to that person.
 */
export async function createCustomFolder(user: UserRow, input: z.infer<typeof CustomFolderInputSchema>): Promise<CustomFolder> {
  let createdBy = user.id
  if (input.parentId) {
    const parent = await loadCustomFolder(user, input.parentId)
    await assertRoomForChild(parent.id)
    createdBy = parent.createdBy
  }
  const { row } = await findOrCreate(createdBy, input.parentId ?? null, input.name, 'conflict')
  await writeAudit('custom_folder.create', row.id, user.id)
  return toCustomFolder(row)
}

/** Upload paths: the named child of a custom folder, made if missing (same name + parent = same folder). */
export async function ensureCustomSubfolder(user: UserRow, parentId: string, name: string): Promise<CustomFolder> {
  const parsed = FileNameSchema.safeParse(name)
  if (!parsed.success) throw new AppError('VALIDATION', `Invalid folder name: ${name}`)
  const parent = await loadCustomFolder(user, parentId)
  await assertRoomForChild(parent.id)
  const { row, created } = await findOrCreate(parent.createdBy, parent.id, parsed.data, 'reuse')
  if (created) await writeAudit('custom_folder.create', row.id, user.id)
  return toCustomFolder(row)
}

/** Renames the record, then each part folder in Google so the Drives match; a Google failure never undoes the rename. */
export async function renameCustomFolder(user: UserRow, id: string, input: z.infer<typeof CustomFolderPatchSchema>): Promise<CustomFolder> {
  const folder = await loadCustomFolder(user, id)
  const row = await db.transaction(async (tx) => {
    await tx.execute(nameLock(folder.createdBy, folder.parentId, input.name))
    const [clash] = await tx
      .select({ id: customFolders.id })
      .from(customFolders)
      .where(and(siblingWhere(folder.createdBy, folder.parentId, input.name), ne(customFolders.id, id)))
      .limit(1)
    if (clash) throw new AppError('CONFLICT', 'A custom folder with this name already exists here')
    const [updated] = await tx.update(customFolders).set({ name: input.name }).where(eq(customFolders.id, id)).returning()
    if (!updated) throw new AppError('NOT_FOUND', 'Custom folder not found') // removed meanwhile
    return updated
  })
  const parts = await db
    .select({ folderId: customFolderParts.folderId })
    .from(customFolderParts)
    .innerJoin(files, and(eq(files.id, customFolderParts.folderId), eq(files.trashed, false)))
    .where(eq(customFolderParts.customFolderId, id))
  const results = await Promise.allSettled(parts.map((p) => patchFile(user, p.folderId, { name: input.name })))
  const failed = results.filter((r) => r.status === 'rejected').length
  if (failed > 0) log.warn('custom folder part rename failed', { customFolderId: id, failed })
  await writeAudit('custom_folder.rename', id, user.id)
  return toCustomFolder(row)
}

/** Forgets the folder and its whole subtree (parts cascade); every file stays where it is in its Drive. */
export async function removeCustomFolder(user: UserRow, id: string): Promise<{ id: string }> {
  await loadCustomFolder(user, id)
  // parent_id cascades, so deleting this row removes the subtree and every part record.
  await db.delete(customFolders).where(eq(customFolders.id, id))
  await writeAudit('custom_folder.remove', id, user.id)
  return { id }
}

/**
 * The real folder on this Drive that holds this custom folder's files there. Made on first use: top level in the
 * Drive root, a subfolder inside its parent's part (recursively). Automatic uploads need whole-Drive write.
 */
export async function ensureCustomFolderPart(user: UserRow, customFolderId: string, driveAccountId: string): Promise<FileRow> {
  const folder = await loadCustomFolder(user, customFolderId)
  await assertDriveAccess(user, driveAccountId, 'write')
  return ensurePart(user.id, folder, driveAccountId, 0)
}

async function currentPart(customFolderId: string, driveAccountId: string): Promise<FileRow | null> {
  const [row] = await db
    .select({ file: files })
    .from(customFolderParts)
    .innerJoin(files, eq(files.id, customFolderParts.folderId))
    .where(and(eq(customFolderParts.customFolderId, customFolderId), eq(customFolderParts.driveAccountId, driveAccountId)))
    .limit(1)
  return row?.file ?? null
}

async function ensurePart(userId: string, folder: CustomFolderRow, driveAccountId: string, depth: number): Promise<FileRow> {
  if (depth > MAX_FOLDER_DEPTH) throw new AppError('UNPROCESSABLE', 'Custom folders are nested too deeply')
  const existing = await currentPart(folder.id, driveAccountId)
  if (existing && !existing.trashed) return existing
  if (existing) {
    // Its folder was trashed in Drive: forget it and make (or adopt) a new one.
    await db.delete(customFolderParts).where(and(eq(customFolderParts.customFolderId, folder.id), eq(customFolderParts.driveAccountId, driveAccountId)))
  }

  let parentProviderId: string
  if (folder.parentId === null) {
    const [drive] = await db.select({ rootFolderId: driveAccounts.rootFolderId, status: driveAccounts.status }).from(driveAccounts).where(eq(driveAccounts.id, driveAccountId)).limit(1)
    if (!drive) throw new AppError('NOT_FOUND', 'Drive not found')
    if (drive.status !== 'active') throw new AppError('CONFLICT', 'This Drive needs to be reconnected')
    parentProviderId = drive.rootFolderId
  } else {
    const [parent] = await db.select().from(customFolders).where(eq(customFolders.id, folder.parentId)).limit(1)
    if (!parent) throw new AppError('NOT_FOUND', 'Custom folder not found')
    parentProviderId = (await ensurePart(userId, parent, driveAccountId, depth + 1)).providerFileId
  }

  // Always a new folder (Google allows same-name siblings): adopting a person's own folder would pull it into the
  // custom folder, and a later rename would rename their real folder.
  const item = await createFolderIn(driveAccountId, parentProviderId, folder.name, userId)
  const [row] = await db.select().from(files).where(eq(files.id, item.id)).limit(1)
  if (!row) throw new AppError('INTERNAL', 'The new folder was not indexed')
  const [won] = await db.insert(customFolderParts).values({ customFolderId: folder.id, driveAccountId, folderId: row.id }).onConflictDoNothing().returning()
  if (won) return row
  // A parallel request stored its part first; use that one (a folder we just made stays, empty).
  return (await currentPart(folder.id, driveAccountId)) ?? row
}

/**
 * Files in every part of this custom folder merged into one listing: one query over the (Drive, parent) pairs,
 * filtered by what the viewer may see; folders are left out because subfolders are custom subfolders.
 */
export async function listCustomFolderItems(user: UserRow, id: string, q: z.infer<typeof CustomFolderItemsQuerySchema>): Promise<Paged<LocatedFileItem>> {
  await loadCustomFolder(user, id)
  const [scope, parts] = await Promise.all([
    userScope(user),
    db
      .select({ driveId: files.driveAccountId, pid: files.providerFileId })
      .from(customFolderParts)
      .innerJoin(files, and(eq(files.id, customFolderParts.folderId), eq(files.trashed, false)))
      .where(eq(customFolderParts.customFolderId, id)),
  ])
  if (parts.length === 0) return paged([], { page: q.page, limit: q.limit, total: 0 })
  const where = and(
    or(...parts.map((p) => and(eq(files.driveAccountId, p.driveId), eq(files.parentProviderId, p.pid)))),
    eq(files.trashed, false),
    eq(files.isFolder, false),
    visibleFilesSql(scope),
  )
  const column = SORT_COLUMNS[q.sort]
  const [rows, [{ count }]] = await Promise.all([
    db
      .select()
      .from(files)
      .where(where)
      .orderBy(q.dir === 'desc' ? desc(column) : asc(column), asc(files.id))
      .limit(q.limit)
      .offset(pageOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(files).where(where),
  ])
  return paged(await toLocatedItems(rows, scope), { page: q.page, limit: q.limit, total: count })
}
