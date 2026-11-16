// Purpose: no-login share links — /s (view/edit page), /i (image bytes) and /r (public raw file) (prd F8, F23).
import 'server-only'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import { env } from '@/env'
import { db } from '@/server/db'
import { driveAccounts, files, links } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { Actor, UserRow } from '@/server/api/actor'
import { loadFileForActor, type FileRow } from '@/server/access'
import { writeAudit } from '@/server/audit'
import { getSettings } from '@/server/services/settings'

export type LinkKind = 'edit' | 'view' | 'image' | 'raw'
export type LinkRow = typeof links.$inferSelect

const scryptAsync = promisify(scrypt) as (password: string, salt: string, keylen: number) => Promise<Buffer>
const SLUG_PATTERN = /^[A-Za-z0-9_-]{21}$/
const DAY_MS = 86_400_000

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${(await scryptAsync(password, salt, 64)).toString('hex')}`
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [salt, key] = hash.split(':')
  if (!salt || !key) return false
  const expected = Buffer.from(key, 'hex')
  const actual = await scryptAsync(password, salt, 64)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** Safe last URL segment: keeps the real name and extension, percent-encoded. */
export function urlFileName(file: Pick<FileRow, 'name' | 'mimeType'>): string {
  const exported = GOOGLE_EXPORTS[file.mimeType]
  const base = exported && !file.name.toLowerCase().endsWith(`.${exported.ext}`) ? `${file.name}.${exported.ext}` : file.name
  return encodeURIComponent(base.replace(/[\\/]/g, '_'))
}

/** Google-native files have no bytes; /r exports them to the Office format instead. */
export const GOOGLE_EXPORTS: Record<string, { mime: string; ext: string }> = {
  'application/vnd.google-apps.document': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  'application/vnd.google-apps.spreadsheet': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
  'application/vnd.google-apps.presentation': { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx' },
  'application/vnd.google-apps.drawing': { mime: 'image/png', ext: 'png' },
}

export function linkUrl(kind: LinkKind, slug: string, file: Pick<FileRow, 'name' | 'mimeType'>): string {
  const base = env.NEXT_PUBLIC_APP_URL
  if (kind === 'raw') return `${base}/r/${slug}/${urlFileName(file)}`
  if (kind === 'image') {
    const ext = /\.(jpe?g|png|webp|gif|avif)$/i.exec(file.name)?.[1]?.toLowerCase() ?? 'jpg'
    return `${base}/i/${slug}.${ext}`
  }
  return `${base}/s/${slug}`
}

export const CreateLinkSchema = z.object({
  fileId: z.string().uuid(),
  kind: z.enum(['edit', 'view', 'image', 'raw']).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
  password: z.string().min(8).max(128).optional(),
})

export const UpdateLinkSchema = z.object({ expiresInDays: z.number().int().min(1).max(365).nullable() })

function assertKindFits(kind: LinkKind, file: FileRow): void {
  if (kind === 'image' && (file.isFolder || !file.mimeType.startsWith('image/'))) throw new AppError('UNPROCESSABLE', 'Image links are only for image files')
  if (kind === 'raw' && file.isFolder) throw new AppError('UNPROCESSABLE', 'Folders cannot have a raw link; share the folder instead')
  if (kind === 'raw' && file.mimeType.startsWith('application/vnd.google-apps.') && !GOOGLE_EXPORTS[file.mimeType]) {
    throw new AppError('UNPROCESSABLE', 'This Google file type cannot be downloaded as a file')
  }
}

// Edit links follow the admin's default expiry unless the caller chose one; other kinds never expire by default.
function expiryFor(kind: LinkKind, requestedDays: number | undefined, editDefaultDays: number | null): Date | null {
  const days = requestedDays ?? (kind === 'edit' ? editDefaultDays : null)
  return days ? new Date(Date.now() + days * DAY_MS) : null
}

/**
 * One active link per (file, kind): a second click returns the same URL and never changes
 * its password or expiry; options apply only when a new link is created.
 */
export async function createShareLink(user: UserRow, input: z.infer<typeof CreateLinkSchema>) {
  // Making a file public is an edit-level action for every link kind (viewers can only open links);
  // edit rights may come from the whole Drive or from a folder grant above the file.
  const file = await loadFileForActor({ kind: 'user', user }, input.fileId, 'write')
  const config = await getSettings()
  const kind: LinkKind = input.kind ?? config.copy_link_default
  return issueLink(file, kind, { createdBy: user.id, auditBy: user.id, expiresAt: expiryFor(kind, input.expiresInDays, config.copy_link_expiry_days), password: input.password })
}

/** Reuses the file's active link of this kind, or creates one (shared by the portal and the API). */
async function issueLink(
  file: FileRow,
  kind: LinkKind,
  opts: { createdBy: string | null; auditBy?: string; auditNote?: string; expiresAt: Date | null; password?: string },
) {
  assertKindFits(kind, file)

  const [existing] = await db
    .select()
    .from(links)
    .where(and(eq(links.fileId, file.id), eq(links.kind, kind), isNull(links.revokedAt)))
    .limit(1)
  if (existing && !(existing.expiresAt && existing.expiresAt < new Date())) {
    return { slug: existing.slug, kind, url: linkUrl(kind, existing.slug, file), created: false, name: file.title ?? file.name }
  }

  const slug = nanoid(21)
  await db.insert(links).values({
    slug,
    kind,
    fileId: file.id,
    createdBy: opts.createdBy,
    expiresAt: opts.expiresAt,
    passwordHash: opts.password ? await hashPassword(opts.password) : null,
  })
  await writeAudit('link.create', opts.auditNote ? `${file.id} ${opts.auditNote}` : file.id, opts.auditBy, slug)
  return { slug, kind, url: linkUrl(kind, slug, file), created: true, name: file.title ?? file.name }
}

export const PublicLinkSchema = z.object({ kind: z.enum(['raw', 'image']).default('raw') }).default({ kind: 'raw' })

/**
 * Permanent public link for a file, for API keys (scope links:create) and signed-in users alike: `raw` =
 * /r/<slug>/<name.ext> (real bytes and extension, e.g. for Amazon listings), `image` = /i/<slug>.<ext>. Calling it
 * again returns the same URL. A key reaches only files inside its folders; making a file public needs edit rights.
 */
export async function createPublicLink(actor: Actor, fileId: string, input: z.infer<typeof PublicLinkSchema>) {
  const file = await loadFileForActor(actor, fileId, 'write', { folder: false })
  return actor.kind === 'user'
    ? issueLink(file, input.kind, { createdBy: actor.user.id, auditBy: actor.user.id, expiresAt: null })
    : issueLink(file, input.kind, { createdBy: null, auditNote: `key:${actor.key.id}`, expiresAt: null })
}

export const BULK_LINK_MAX = 500

export const BulkLinkSchema = z.object({
  fileIds: z.array(z.string().uuid()).min(1).max(BULK_LINK_MAX),
  kind: z.enum(['edit', 'view', 'image', 'raw']).optional(),
})

const SKIP_REASON: Record<string, string> = {
  FORBIDDEN: 'no edit rights',
  NOT_FOUND: 'not found',
  UNPROCESSABLE: 'not supported for this link type',
  CONFLICT: 'Drive needs reconnecting',
}

/**
 * One link per selected file in a single request (prd F25). Each file is checked on its own, so a mixed
 * selection returns every link it can and explains each skip instead of failing the whole batch.
 */
export async function createShareLinksBulk(user: UserRow, input: z.infer<typeof BulkLinkSchema>) {
  const links: { fileId: string; name: string; url: string }[] = []
  const skipped: { fileId: string; name: string | null; reason: string }[] = []
  for (const fileId of [...new Set(input.fileIds)]) {
    try {
      const link = await createShareLink(user, { fileId, kind: input.kind })
      links.push({ fileId, name: link.name, url: link.url })
    } catch (err) {
      if (!(err instanceof AppError)) throw err
      const [row] = await db.select({ name: files.name }).from(files).where(eq(files.id, fileId)).limit(1)
      skipped.push({ fileId, name: err.code === 'FORBIDDEN' ? null : (row?.name ?? null), reason: SKIP_REASON[err.code] ?? err.message })
    }
  }
  if (links.length > 0) await writeAudit('link.bulk_create', `${links.length} links`, user.id)
  return { links, skipped }
}

export async function listShareLinks(user: UserRow) {
  const isManager = user.role === 'owner'
  const rows = await db
    .select({ link: links, name: files.name, title: files.title, mimeType: files.mimeType, driveColor: driveAccounts.color })
    .from(links)
    .innerJoin(files, eq(links.fileId, files.id))
    .innerJoin(driveAccounts, eq(files.driveAccountId, driveAccounts.id))
    .where(and(isNull(links.revokedAt), isManager ? undefined : eq(links.createdBy, user.id)))
    .orderBy(desc(links.createdAt))
    .limit(500)
  return rows.map((r) => ({
    slug: r.link.slug,
    kind: r.link.kind,
    fileId: r.link.fileId,
    fileName: r.title ?? r.name,
    url: linkUrl(r.link.kind, r.link.slug, { name: r.name, mimeType: r.mimeType }),
    hasPassword: Boolean(r.link.passwordHash),
    views: r.link.views,
    expiresAt: r.link.expiresAt,
    createdAt: r.link.createdAt,
    driveColor: r.driveColor,
  }))
}

/** Only the link's creator, an admin or the owner may change or revoke a link. */
async function manageableLink(user: UserRow, slug: string): Promise<LinkRow> {
  if (!SLUG_PATTERN.test(slug)) throw new AppError('NOT_FOUND', 'Link not found')
  const [link] = await db.select().from(links).where(eq(links.slug, slug)).limit(1)
  if (!link || link.revokedAt) throw new AppError('NOT_FOUND', 'Link not found')
  const isManager = user.role === 'owner'
  if (!isManager && link.createdBy !== user.id) throw new AppError('FORBIDDEN', 'You can only change your own links')
  return link
}

export async function updateShareLink(user: UserRow, slug: string, input: z.infer<typeof UpdateLinkSchema>) {
  const link = await manageableLink(user, slug)
  const expiresAt = input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * DAY_MS)
  await db.update(links).set({ expiresAt }).where(eq(links.id, link.id))
  return { slug, expiresAt }
}

export async function revokeShareLink(user: UserRow, slug: string) {
  const link = await manageableLink(user, slug)
  await db.update(links).set({ revokedAt: new Date() }).where(eq(links.id, link.id))
  await writeAudit('link.revoke', link.fileId, user.id, slug)
  return { slug }
}

/** Revokes every active link of the given files (used when files are trashed). */
export async function revokeLinksForFiles(fileIds: string[]): Promise<void> {
  if (fileIds.length === 0) return
  await db.update(links).set({ revokedAt: new Date() }).where(and(inArray(links.fileId, fileIds), isNull(links.revokedAt)))
}

export async function getLinkInfo(slug: string): Promise<LinkRow> {
  if (!SLUG_PATTERN.test(slug)) throw new AppError('NOT_FOUND', 'Link not found')
  const [link] = await db.select().from(links).where(eq(links.slug, slug)).limit(1)
  if (!link) throw new AppError('NOT_FOUND', 'Link not found')
  if (link.revokedAt) throw new AppError('GONE', 'This link was turned off by its owner')
  if (link.expiresAt && link.expiresAt < new Date()) throw new AppError('GONE', 'This link has expired')
  return link
}

/** A usable public link: not revoked/expired, file not trashed, Drive still connected. */
export async function getLinkTarget(slug: string) {
  const link = await getLinkInfo(slug)
  const [row] = await db
    .select({ file: files, driveStatus: driveAccounts.status })
    .from(files)
    .innerJoin(driveAccounts, eq(files.driveAccountId, driveAccounts.id))
    .where(eq(files.id, link.fileId))
    .limit(1)
  if (!row || row.file.trashed) throw new AppError('NOT_FOUND', 'Link not found')
  if (row.driveStatus !== 'active') throw new AppError('GONE', 'This file is temporarily unavailable')
  return { link, file: row.file }
}

/** Counts a view without blocking the response path on failure. */
export async function countLinkView(linkId: string): Promise<void> {
  await db.update(links).set({ views: sql`${links.views} + 1` }).where(eq(links.id, linkId))
}
