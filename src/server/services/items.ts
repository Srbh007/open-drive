// Purpose: read side of the portal — folder browsing, file details, search and favorites from the index (prd F4, F9, F11).
import 'server-only'
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { annotations, driveAccounts, files } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { UserRow } from '@/server/api/actor'
import { loadFileForActor, rightOnRow, userScope, visibleFilesSql, type FileRow, type UserScope } from '@/server/access'
import { ancestorsOf } from '@/server/folder-scope'
import { PageQuerySchema, pageOffset } from '@/server/api/pagination'
import { paged } from '@/server/api/response'
import type { FileItem } from '@/lib/types'

export const ItemsQuerySchema = PageQuerySchema.extend({
  parent: z.string().uuid().optional(),
  sort: z.enum(['name', 'modifiedAt', 'size', 'type']).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  foldersOnly: z.enum(['true', 'false']).default('false'),
})

export const SearchQuerySchema = PageQuerySchema.extend({
  q: z.string().trim().min(1).max(200),
  drive: z.string().uuid().optional(),
  type: z.enum(['folder', 'file', 'image', 'video', 'audio', 'document']).optional(),
  favorites: z.enum(['true', 'false']).default('false'),
})

/** Maps index rows to the client DTO, resolving parent Google ids to our ids in one query. */
export async function toFileItems(rows: FileRow[]): Promise<FileItem[]> {
  // Group parent ids by Drive so the lookup uses the (drive_account_id, provider_file_id) index instead of a table scan.
  const byDrive = new Map<string, Set<string>>()
  for (const r of rows) {
    if (!r.parentProviderId) continue
    const set = byDrive.get(r.driveAccountId) ?? new Set<string>()
    set.add(r.parentProviderId)
    byDrive.set(r.driveAccountId, set)
  }
  const parentMap = new Map<string, string>()
  if (byDrive.size > 0) {
    const parents = await db
      .select({ id: files.id, driveAccountId: files.driveAccountId, providerFileId: files.providerFileId })
      .from(files)
      .where(or(...[...byDrive].map(([driveId, ids]) => and(eq(files.driveAccountId, driveId), inArray(files.providerFileId, [...ids])))))
    for (const p of parents) parentMap.set(`${p.driveAccountId}:${p.providerFileId}`, p.id)
  }
  return rows.map((row) => ({
    id: row.id,
    driveAccountId: row.driveAccountId,
    name: row.name,
    title: row.title,
    mimeType: row.mimeType,
    isFolder: row.isFolder,
    size: row.size,
    hasThumbnail: row.hasThumbnail,
    width: row.width,
    height: row.height,
    durationMs: row.durationMs,
    modifiedAt: row.modifiedAt,
    version: row.version,
    parentId: row.parentProviderId ? (parentMap.get(`${row.driveAccountId}:${row.parentProviderId}`) ?? null) : null,
  }))
}

const SORT_COLUMNS = { name: files.name, modifiedAt: files.modifiedAt, size: files.size, type: files.mimeType } as const

/**
 * The Drive "root" of someone who only holds folder grants there: their granted folders (outermost only,
 * so a grant nested inside another grant is reached by browsing), paged in memory — owner-managed, small N.
 */
async function grantedRoots(scope: UserScope, driveId: string, q: z.infer<typeof ItemsQuerySchema>) {
  const grants = scope.folders.filter((g) => g.driveId === driveId)
  if (grants.length === 0) throw new AppError('FORBIDDEN', 'No access to this Drive')
  const rows = await db.select().from(files).where(inArray(files.id, grants.map((g) => g.folderId)))
  const granted = new Set(rows.map((r) => r.id))
  const outer: FileRow[] = []
  for (const row of rows) {
    const ancestors = await ancestorsOf(row.driveAccountId, row.parentProviderId)
    if (!ancestors.some((a) => granted.has(a.id))) outer.push(row)
  }
  outer.sort((a, b) => a.name.localeCompare(b.name) * (q.dir === 'desc' ? -1 : 1))
  const page = outer.slice(pageOffset(q), pageOffset(q) + q.limit)
  return paged(await toFileItems(page), { page: q.page, limit: q.limit, total: outer.length })
}

/** Children of a folder (or the Drive root), folders first, paged — never a live Google call. */
export async function listItems(user: UserRow, driveId: string, q: z.infer<typeof ItemsQuerySchema>) {
  const scope = await userScope(user)
  const [drive] = await db.select({ rootFolderId: driveAccounts.rootFolderId }).from(driveAccounts).where(eq(driveAccounts.id, driveId)).limit(1)
  if (!drive) throw new AppError('NOT_FOUND', 'Drive not found')

  let parentProviderId = drive.rootFolderId
  if (q.parent) {
    // Folder grants are checked against the real row (and its ancestors), never the client's driveId.
    const folder = await loadFileForActor({ kind: 'user', user }, q.parent, 'read', { folder: true })
    if (folder.driveAccountId !== driveId) throw new AppError('NOT_FOUND', 'Folder not found')
    parentProviderId = folder.providerFileId
  } else if (!scope.all && !scope.drives.has(driveId)) {
    return grantedRoots(scope, driveId, q)
  }

  const where = and(
    eq(files.driveAccountId, driveId),
    eq(files.parentProviderId, parentProviderId),
    eq(files.trashed, false),
    q.foldersOnly === 'true' ? eq(files.isFolder, true) : undefined,
  )
  const column = SORT_COLUMNS[q.sort]
  const [rows, [{ count }]] = await Promise.all([
    db
      .select()
      .from(files)
      .where(where)
      .orderBy(desc(files.isFolder), q.dir === 'desc' ? desc(column) : asc(column), asc(files.id))
      .limit(q.limit)
      .offset(pageOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(files).where(where),
  ])
  return paged(await toFileItems(rows), { page: q.page, limit: q.limit, total: count })
}

export const KIND_FILTERS: Record<string, SQL> = {
  folder: sql`${files.isFolder}`,
  file: sql`not ${files.isFolder}`,
  image: sql`${files.mimeType} like 'image/%'`,
  video: sql`${files.mimeType} like 'video/%'`,
  audio: sql`${files.mimeType} like 'audio/%'`,
  document: sql`(${files.mimeType} like 'application/%' or ${files.mimeType} like 'text/%')`,
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** Name, product title, caption and tags across every Drive the user can see. */
export async function searchFiles(user: UserRow, q: z.infer<typeof SearchQuerySchema>) {
  const visible = await visibleWhere(user, q.drive)
  if (visible === null) return paged([], { page: q.page, limit: q.limit, total: 0 })

  const pattern = `%${escapeLike(q.q.toLowerCase())}%`
  const where = and(
    visible,
    eq(files.trashed, false),
    or(
      sql`lower(coalesce(${files.title}, ${files.name})) like ${pattern}`,
      sql`lower(coalesce(${annotations.caption}, '')) like ${pattern}`,
      sql`${q.q.toLowerCase()} = any(${annotations.tags})`,
    ),
    q.type ? KIND_FILTERS[q.type] : undefined,
    q.favorites === 'true' ? eq(annotations.favorite, true) : undefined,
  )
  const base = db.select({ file: files }).from(files).leftJoin(annotations, eq(annotations.fileId, files.id)).where(where)
  const [rows, [{ count }]] = await Promise.all([
    base.orderBy(desc(files.isFolder), desc(files.modifiedAt)).limit(q.limit).offset(pageOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(files).leftJoin(annotations, eq(annotations.fileId, files.id)).where(where),
  ])
  return paged(await toFileItems(rows.map((r) => r.file)), { page: q.page, limit: q.limit, total: count })
}

export async function listFavorites(user: UserRow, q: z.infer<typeof PageQuerySchema>) {
  const visible = await visibleWhere(user)
  if (visible === null) return paged([], { page: q.page, limit: q.limit, total: 0 })
  const where = and(visible, eq(files.trashed, false), eq(annotations.favorite, true))
  const [rows, [{ count }]] = await Promise.all([
    db.select({ file: files }).from(files).innerJoin(annotations, eq(annotations.fileId, files.id)).where(where).orderBy(desc(files.modifiedAt)).limit(q.limit).offset(pageOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(files).innerJoin(annotations, eq(annotations.fileId, files.id)).where(where),
  ])
  return paged(await toFileItems(rows.map((r) => r.file)), { page: q.page, limit: q.limit, total: count })
}

export const AnnotationSchema = z.object({
  caption: z.string().max(500).nullable().optional(),
  description: z.string().max(5000).nullable().optional(),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).optional(),
  favorite: z.boolean().optional(),
})

export async function getAnnotation(fileId: string) {
  const [row] = await db.select().from(annotations).where(eq(annotations.fileId, fileId)).limit(1)
  return row
    ? { caption: row.caption, description: row.description, tags: row.tags, favorite: row.favorite }
    : { caption: null, description: null, tags: [] as string[], favorite: false }
}

/** Upsert that only touches the fields sent, so a favorite click never wipes a caption. */
export async function saveAnnotation(fileId: string, userId: string, input: z.infer<typeof AnnotationSchema>) {
  const now = new Date()
  const set = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined))
  await db
    .insert(annotations)
    .values({ fileId, caption: input.caption ?? null, description: input.description ?? null, tags: input.tags ?? [], favorite: input.favorite ?? false, updatedBy: userId, updatedAt: now })
    .onConflictDoUpdate({ target: annotations.fileId, set: { ...set, updatedBy: userId, updatedAt: now } })
  return getAnnotation(fileId)
}

/**
 * Breadcrumbs for a folder (or a file's folder) plus whether the user may edit there. For someone with only
 * folder grants, the chain starts at their granted folder: names of folders above it are never revealed.
 */
export async function folderPath(user: UserRow, id: string): Promise<{ crumbs: { id: string; name: string }[]; canEdit: boolean }> {
  const row = await loadFileForActor({ kind: 'user', user }, id, 'read')
  const scope = await userScope(user)
  const chain = (await ancestorsOf(row.driveAccountId, row.parentProviderId)).sort((a, b) => b.depth - a.depth)
  let crumbs = chain.map((a) => ({ id: a.id, name: a.name }))
  if (row.isFolder) crumbs = [...crumbs, { id: row.id, name: row.name }]
  if (!scope.all && !scope.drives.has(row.driveAccountId)) {
    const granted = new Set(scope.folders.map((g) => g.folderId))
    const start = crumbs.findIndex((c) => granted.has(c.id))
    crumbs = start >= 0 ? crumbs.slice(start) : []
  }
  return { crumbs, canEdit: (await rightOnRow(scope, row)) === 'write' }
}

/**
 * Visible-files filter, optionally narrowed to one Drive. `undefined` = no restriction (owner/admin);
 * `null` = the user can see nothing at all.
 */
async function visibleWhere(user: UserRow, driveId?: string): Promise<SQL | undefined | null> {
  const scope = await userScope(user)
  if (driveId && !scope.all && !scope.drives.has(driveId) && !scope.folders.some((g) => g.driveId === driveId)) {
    throw new AppError('FORBIDDEN', 'No access to this Drive')
  }
  if (!scope.all && scope.drives.size === 0 && scope.folders.length === 0) return null
  return and(visibleFilesSql(scope), driveId ? eq(files.driveAccountId, driveId) : undefined)
}

export const GalleryQuerySchema = PageQuerySchema.extend({ drive: z.string().uuid().optional() })

/** Every photo and video the user can see, newest first (prd: Gallery in the navigation pane). */
export async function listGallery(user: UserRow, q: z.infer<typeof GalleryQuerySchema>) {
  const visible = await visibleWhere(user, q.drive)
  if (visible === null) return paged([], { page: q.page, limit: q.limit, total: 0 })
  const where = and(visible, eq(files.trashed, false), or(KIND_FILTERS.image, KIND_FILTERS.video))
  const [rows, [{ count }]] = await Promise.all([
    db.select().from(files).where(where).orderBy(desc(files.modifiedAt), desc(files.id)).limit(q.limit).offset(pageOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(files).where(where),
  ])
  return paged(await toFileItems(rows), { page: q.page, limit: q.limit, total: count })
}
