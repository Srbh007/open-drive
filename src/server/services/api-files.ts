// Purpose: the public `File` object of the v1 contract (docs/architecture.md §5.1) and the EG read API.
import 'server-only'
import { and, desc, eq, gte, inArray, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/server/db'
import { annotations, files } from '@/server/db/schema'
import type { FileRow } from '@/server/access'
import { ancestorsOf, descendantFolderIdsSql, pathFromAncestors } from '@/server/folder-scope'
import { PageQuerySchema, pageOffset } from '@/server/api/pagination'
import { paged } from '@/server/api/response'

export type ApiFile = {
  id: string
  name: string
  path: string
  mimeType: string
  sizeBytes: number
  checksum: string | null
  checksumAlgorithm: 'sha256' | 'md5' | null
  width: number | null
  height: number | null
  durationSeconds: number | null
  thumbnailUrl: string | null
  tags: string[]
  description: string | null
  postId: string | null
  driveId: string
  folderId: string | null
  createdAt: string | null
  updatedAt: string | null
}

export type ApiFolder = { id: string; name: string; path: string; driveId: string; updatedAt: string | null }

const POST_ID_TAG = /^postid:(.+)$/i

/** Pure mapping; `path` is the folder path the file sits in, `folderId` its parent folder (if indexed). */
export function toApiFile(row: FileRow, ctx: { path: string; folderId: string | null; tags: string[] }): ApiFile {
  const tagPostId = ctx.tags.map((t) => POST_ID_TAG.exec(t)?.[1]).find(Boolean)
  return {
    id: row.id,
    name: row.name,
    path: ctx.path,
    mimeType: row.mimeType,
    sizeBytes: row.size,
    checksum: row.checksumSha256 ?? row.checksumMd5 ?? null,
    checksumAlgorithm: row.checksumSha256 ? 'sha256' : row.checksumMd5 ? 'md5' : null,
    width: row.width,
    height: row.height,
    durationSeconds: row.durationMs === null ? null : Math.round(row.durationMs / 100) / 10,
    thumbnailUrl: row.hasThumbnail ? `/api/v1/files/${row.id}/thumbnail` : null,
    tags: ctx.tags,
    description: row.description,
    postId: row.postId ?? tagPostId?.toUpperCase() ?? null,
    driveId: row.driveAccountId,
    folderId: ctx.folderId,
    createdAt: row.createdAt?.toISOString() ?? null,
    updatedAt: row.modifiedAt?.toISOString() ?? null,
  }
}

async function tagsFor(ids: string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map()
  const rows = await db.select({ fileId: annotations.fileId, tags: annotations.tags }).from(annotations).where(inArray(annotations.fileId, ids))
  return new Map(rows.map((r) => [r.fileId, r.tags]))
}

/** Builds full File objects; ancestors are fetched once per distinct parent folder. */
export async function toApiFiles(rows: FileRow[]): Promise<ApiFile[]> {
  const tags = await tagsFor(rows.map((r) => r.id))
  const parents = new Map<string, { path: string; folderId: string | null }>()
  for (const row of rows) {
    const key = `${row.driveAccountId}:${row.parentProviderId ?? ''}`
    if (parents.has(key)) continue
    const chain = await ancestorsOf(row.driveAccountId, row.parentProviderId)
    parents.set(key, { path: pathFromAncestors(chain), folderId: chain.find((a) => a.depth === 1)?.id ?? null })
  }
  return rows.map((row) => {
    const parent = parents.get(`${row.driveAccountId}:${row.parentProviderId ?? ''}`) ?? { path: '/', folderId: null }
    return toApiFile(row, { ...parent, tags: tags.get(row.id) ?? [] })
  })
}

export async function toApiFolder(row: FileRow): Promise<ApiFolder> {
  const chain = await ancestorsOf(row.driveAccountId, row.parentProviderId)
  return { id: row.id, name: row.name, path: pathFromAncestors(chain, row.name), driveId: row.driveAccountId, updatedAt: row.modifiedAt?.toISOString() ?? null }
}

export const FolderFilesQuerySchema = PageQuerySchema.extend({
  modifiedSince: z.coerce.date().optional(),
  type: z
    .string()
    .regex(/^(image|video|audio|document|other|[a-z]+\/[a-z0-9.+*-]+|[a-z]+\/)$/i, 'type must be image, video, audio, document, other or a MIME type/prefix')
    .optional(),
  recursive: z.enum(['true', 'false']).default('false'),
})

const TYPE_FILTERS: Record<string, SQL> = {
  image: sql`${files.mimeType} like 'image/%'`,
  video: sql`${files.mimeType} like 'video/%'`,
  audio: sql`${files.mimeType} like 'audio/%'`,
  document: sql`(${files.mimeType} like 'application/%' or ${files.mimeType} like 'text/%')`,
  other: sql`not (${files.mimeType} like 'image/%' or ${files.mimeType} like 'video/%' or ${files.mimeType} like 'audio/%' or ${files.mimeType} like 'application/%' or ${files.mimeType} like 'text/%')`,
}

function typeFilter(type: string | undefined): SQL | undefined {
  if (!type) return undefined
  const named = TYPE_FILTERS[type.toLowerCase()]
  if (named) return named
  if (type.endsWith('/')) return sql`${files.mimeType} like ${type.toLowerCase() + '%'}`
  return eq(files.mimeType, type.toLowerCase())
}

/** Files (not folders) in a folder, newest first; `recursive` walks every sub-folder. */
export async function listFolderFiles(folder: FileRow, q: z.infer<typeof FolderFilesQuerySchema>) {
  const parentFilter =
    q.recursive === 'true'
      ? sql`${files.parentProviderId} in ${descendantFolderIdsSql(folder.driveAccountId, folder.providerFileId)}`
      : eq(files.parentProviderId, folder.providerFileId)
  const where = and(
    eq(files.driveAccountId, folder.driveAccountId),
    parentFilter,
    eq(files.isFolder, false),
    eq(files.trashed, false),
    q.modifiedSince ? gte(files.modifiedAt, q.modifiedSince) : undefined,
    typeFilter(q.type),
  )
  const [rows, [{ count }]] = await Promise.all([
    db.select().from(files).where(where).orderBy(desc(files.modifiedAt), desc(files.id)).limit(q.limit).offset(pageOffset(q)),
    db.select({ count: sql<number>`count(*)::int` }).from(files).where(where),
  ])
  return paged(await toApiFiles(rows), { page: q.page, limit: q.limit, total: count })
}
