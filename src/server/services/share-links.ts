// Purpose: no-login share links — /s (view/edit page), /i (image bytes) and /r (public raw file) (prd F8, F23).
import 'server-only'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'
import { env } from '@/env'
import { db } from '@/server/db'
import { auditLog, driveAccounts, files, links, users } from '@/server/db/schema'
import { AppError } from '@/server/api/errors'
import type { Actor, UserRow } from '@/server/api/actor'
import { loadFileForActor, rightOnRow, userScope, type FileRow, type UserScope } from '@/server/access'
import { writeAudit } from '@/server/audit'
import { loadUserRow } from '@/server/user-cache'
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

const REVOKE_NOTE = 'creator lost access'

function isActive(link: LinkRow, now = new Date()): boolean {
  return !(link.expiresAt && link.expiresAt < now)
}

/**
 * One active link per (file, kind): a plain second click returns the same URL. Asking for a password or
 * expiry the existing link does not have is refused (409) instead of quietly handing back the old link.
 */
export async function createShareLink(user: UserRow, input: z.infer<typeof CreateLinkSchema>) {
  // Making a file public is an edit-level action for every link kind (viewers can only open links);
  // edit rights may come from the whole Drive or from a folder grant above the file.
  const file = await loadFileForActor({ kind: 'user', user }, input.fileId, 'write')
  const config = await getSettings()
  const kind: LinkKind = input.kind ?? config.copy_link_default
  // /r and /i serve bytes directly and never ask for a password, so a password there would be a false promise.
  if (input.password && (kind === 'raw' || kind === 'image')) throw new AppError('UNPROCESSABLE', 'Raw and image links cannot have a password')
  return issueLink(file, kind, {
    createdBy: user.id,
    auditBy: user.id,
    expiresAt: expiryFor(kind, input.expiresInDays, config.copy_link_expiry_days),
    expiryRequested: input.expiresInDays !== undefined,
    password: input.password,
  })
}

// A requested expiry "matches" an existing link when both end within a day of each other (repeat clicks drift).
function sameExpiry(existing: Date | null, wanted: Date | null): boolean {
  if (!existing || !wanted) return existing === wanted
  return Math.abs(existing.getTime() - wanted.getTime()) < DAY_MS
}

/** Reuses the file's active link of this kind, or creates one (shared by the portal and the API). */
async function issueLink(
  file: FileRow,
  kind: LinkKind,
  opts: { createdBy: string | null; auditBy?: string; auditNote?: string; expiresAt: Date | null; expiryRequested?: boolean; password?: string },
) {
  assertKindFits(kind, file)

  const [existing] = await db
    .select()
    .from(links)
    .where(and(eq(links.fileId, file.id), eq(links.kind, kind), isNull(links.revokedAt)))
    .limit(1)
  // A link whose creator lost access no longer serves (getLinkTarget says 410); handing it back would give the
  // caller a dead URL, so it is turned off and a fresh one made for the caller.
  const dead = Boolean(existing?.createdBy && isActive(existing) && !(await creatorAllows(await loadUserRow(existing.createdBy), kind, file)))
  if (existing && !dead && isActive(existing)) {
    // Protection was asked for that the live link lacks (or a different password): handing back the old link
    // would look like success, so the caller must turn it off first.
    const passwordMismatch = opts.password !== undefined && !(existing.passwordHash && (await verifyPassword(opts.password, existing.passwordHash)))
    const expiryMismatch = opts.expiryRequested === true && !sameExpiry(existing.expiresAt, opts.expiresAt)
    if (passwordMismatch || expiryMismatch) {
      throw new AppError('CONFLICT', 'This file already has a link of this type; turn it off first to make a new one with a password or expiry')
    }
    return { slug: existing.slug, kind, url: linkUrl(kind, existing.slug, file), created: false, name: file.title ?? file.name }
  }

  const slug = nanoid(21)
  const passwordHash = opts.password ? await hashPassword(opts.password) : null
  // Revoking the dead link and inserting its replacement commit together, so a failed insert never leaves the
  // file with its old link off and nothing in its place.
  await db.transaction(async (tx) => {
    if (existing && dead) await tx.update(links).set({ revokedAt: new Date() }).where(eq(links.id, existing.id))
    await tx.insert(links).values({ slug, kind, fileId: file.id, createdBy: opts.createdBy, expiresAt: opts.expiresAt, passwordHash })
    await tx.insert(auditLog).values([
      ...(existing && dead ? [{ action: 'link.revoke', target: `${file.id} ${REVOKE_NOTE}`, userId: opts.auditBy, linkSlug: existing.slug }] : []),
      { action: 'link.create', target: opts.auditNote ? `${file.id} ${opts.auditNote}` : file.id, userId: opts.auditBy, linkSlug: slug },
    ])
  })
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

type BulkFile = { file: FileRow; driveStatus: string }

/** Same checks, in the same order, as createShareLink (exists, edit right, Drive connected, kind fits), in memory. */
async function bulkSkipCode(scope: UserScope, row: BulkFile | undefined, kind: LinkKind): Promise<string | null> {
  if (!row || row.file.trashed) return 'NOT_FOUND'
  if ((await rightOnRow(scope, row.file)) !== 'write') return 'FORBIDDEN'
  if (row.driveStatus !== 'active') return 'CONFLICT'
  try {
    assertKindFits(kind, row.file)
  } catch {
    return 'UNPROCESSABLE'
  }
  return null
}

/**
 * One link per selected file in a single request (prd F25). Each file is checked on its own, so a mixed
 * selection returns every link it can and explains each skip instead of failing the whole batch. Files and
 * existing links load in one query each and new links go in one insert (not ~5 queries per file).
 */
export async function createShareLinksBulk(user: UserRow, input: z.infer<typeof BulkLinkSchema>) {
  const ids = [...new Set(input.fileIds)]
  const config = await getSettings()
  const kind: LinkKind = input.kind ?? config.copy_link_default
  const [fileRows, linkRows, scope] = await Promise.all([
    db
      .select({ file: files, driveStatus: driveAccounts.status })
      .from(files)
      .innerJoin(driveAccounts, eq(files.driveAccountId, driveAccounts.id))
      .where(inArray(files.id, ids)),
    db.select().from(links).where(and(inArray(links.fileId, ids), eq(links.kind, kind), isNull(links.revokedAt))),
    userScope(user),
  ])
  const byId = new Map(fileRows.map((r) => [r.file.id, r]))
  const now = new Date()
  const existingByFile = new Map(linkRows.filter((l) => isActive(l, now)).map((l) => [l.fileId, l]))
  const expiresAt = expiryFor(kind, undefined, config.copy_link_expiry_days)
  // Creators of the links that could be reused, loaded in one query.
  const creatorIds = [...new Set([...existingByFile.values()].flatMap((l) => (l.createdBy ? [l.createdBy] : [])))]
  const creatorRows = creatorIds.length > 0 ? await db.select().from(users).where(inArray(users.id, creatorIds)) : []
  const creators = new Map(creatorRows.map((u) => [u.id, u]))

  const dead: LinkRow[] = []
  const made: { fileId: string; name: string; url: string }[] = []
  const skipped: { fileId: string; name: string | null; reason: string }[] = []
  const fresh: (typeof links.$inferInsert)[] = []
  for (const fileId of ids) {
    const row = byId.get(fileId)
    const code = await bulkSkipCode(scope, row, kind)
    if (code || !row) {
      // FORBIDDEN hides the name so the response never reveals a file the caller cannot see.
      skipped.push({ fileId, name: code === 'FORBIDDEN' ? null : (row?.file.name ?? null), reason: SKIP_REASON[code ?? 'NOT_FOUND'] ?? 'not found' })
      continue
    }
    let existing = existingByFile.get(fileId)
    // Same rule as issueLink: a link whose creator lost access is turned off and replaced, never handed back.
    if (existing?.createdBy && !(await creatorAllows(creators.get(existing.createdBy), kind, row.file))) {
      dead.push(existing)
      existing = undefined
    }
    const slug = existing?.slug ?? nanoid(21)
    if (!existing) fresh.push({ slug, kind, fileId, createdBy: user.id, expiresAt })
    made.push({ fileId, name: row.file.title ?? row.file.name, url: linkUrl(kind, slug, row.file) })
  }
  // One multi-row audit insert: the same per-link rows issueLink writes, plus the batch summary.
  const audit: (typeof auditLog.$inferInsert)[] = [
    ...dead.map((l) => ({ action: 'link.revoke', target: `${l.fileId} ${REVOKE_NOTE}`, userId: user.id, linkSlug: l.slug })),
    ...fresh.map((l) => ({ action: 'link.create', target: l.fileId, userId: user.id, linkSlug: l.slug })),
  ]
  if (made.length > 0) audit.push({ action: 'link.bulk_create', target: `${made.length} links (${fresh.length} new)`, userId: user.id })
  // Revokes, new links and audit rows commit together: a failed insert must not leave dead links off unreplaced.
  if (audit.length > 0) {
    await db.transaction(async (tx) => {
      if (dead.length > 0) await tx.update(links).set({ revokedAt: new Date() }).where(inArray(links.id, dead.map((l) => l.id)))
      if (fresh.length > 0) await tx.insert(links).values(fresh)
      await tx.insert(auditLog).values(audit)
    })
  }
  return { links: made, skipped }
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

/**
 * The owner may change or revoke any link. Anyone else must have created it AND still have edit rights on the
 * file: someone moved to read-only or out of the team must not keep steering a public link. Turning a link off
 * is always safe, so the creator may still revoke it when the file is trashed or its Drive is disconnected.
 */
async function manageableLink(user: UserRow, slug: string, action: 'update' | 'revoke'): Promise<LinkRow> {
  if (!SLUG_PATTERN.test(slug)) throw new AppError('NOT_FOUND', 'Link not found')
  const [link] = await db.select().from(links).where(eq(links.slug, slug)).limit(1)
  if (!link || link.revokedAt) throw new AppError('NOT_FOUND', 'Link not found')
  if (user.role === 'owner') return link
  if (link.createdBy !== user.id) throw new AppError('FORBIDDEN', 'You can only change your own links')
  try {
    await loadFileForActor({ kind: 'user', user }, link.fileId, 'write')
  } catch (err) {
    // loadFileForActor: NOT_FOUND = file trashed (links cascade on delete), CONFLICT = Drive disconnected.
    const fileUnavailable = err instanceof AppError && (err.code === 'NOT_FOUND' || err.code === 'CONFLICT')
    if (!(action === 'revoke' && fileUnavailable)) throw err
  }
  return link
}

// Expiry changes are audited like create and revoke: extending a public link is as sensitive as making one.
export async function updateShareLink(user: UserRow, slug: string, input: z.infer<typeof UpdateLinkSchema>) {
  const link = await manageableLink(user, slug, 'update')
  const expiresAt = input.expiresInDays === null ? null : new Date(Date.now() + input.expiresInDays * DAY_MS)
  await db.update(links).set({ expiresAt }).where(eq(links.id, link.id))
  await writeAudit('link.update', link.fileId, user.id, slug)
  return { slug, expiresAt }
}

export async function revokeShareLink(user: UserRow, slug: string) {
  const link = await manageableLink(user, slug, 'revoke')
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

/**
 * Whether a link's creator could still share this file: owner, or approved and able to read it (edit for upload
 * links). `creator` undefined means the account is gone. The scope comes from the 10 s user cache.
 */
async function creatorAllows(creator: UserRow | undefined, kind: LinkKind, file: FileRow): Promise<boolean> {
  if (!creator) return false
  if (creator.role === 'owner') return true
  if (creator.status !== 'approved') return false
  const scope = await userScope(creator)
  // A whole-Drive grant or managed Drive already decides it, so skip rightOnRow's ancestor walk on this hot path
  // (rightOnRow itself only short-circuits on write; a read grant would still walk folders for an upgrade).
  const driveRight = scope.drives.get(file.driveAccountId)
  if (driveRight === true || (driveRight === false && kind !== 'edit')) return true
  const right = await rightOnRow(scope, file)
  return kind === 'edit' ? right === 'write' : right !== null
}

/**
 * A link made by a team member lives only as long as that person could still share it. Owner-made and API-key
 * links (createdBy null) pass; key links run no query. The creator's row comes from the 10 s user cache.
 */
async function assertCreatorStillAllowed(link: LinkRow, file: FileRow): Promise<void> {
  if (!link.createdBy) return
  if (!(await creatorAllows(await loadUserRow(link.createdBy), link.kind, file))) throw new AppError('GONE', 'This link is no longer available')
}

/** A usable public link: not revoked/expired, file not trashed, Drive still connected, creator still allowed. */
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
  await assertCreatorStillAllowed(link, row.file)
  return { link, file: row.file }
}

/** Counts a view without blocking the response path on failure. */
export async function countLinkView(linkId: string): Promise<void> {
  await db.update(links).set({ views: sql`${links.views} + 1` }).where(eq(links.id, linkId))
}
