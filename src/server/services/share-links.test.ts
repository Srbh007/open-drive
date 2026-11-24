// @vitest-environment node
// Purpose: share links — password utils, creator-still-allowed rules, conflict rules, bulk create (OD-136 phase A).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { auditLog, driveAccounts, files, links, userDriveAccess, users } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('nanoid', async (orig) => {
  const real = await orig<typeof import('nanoid')>()
  return { ...real, nanoid: vi.fn((size?: number) => real.nanoid(size)) }
})
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

const { hashPassword, verifyPassword, createShareLink, createShareLinksBulk, updateShareLink, revokeShareLink, getLinkTarget } = await import('./share-links')
const { clearUserCache } = await import('@/server/user-cache')
const { nanoid } = await import('nanoid')

describe('Links Password Utilities', () => {
  it('should hash and verify a password correctly', async () => {
    const hash = await hashPassword('my-super-secret-password')
    expect(hash).toContain(':')
    expect(await verifyPassword('my-super-secret-password', hash)).toBe(true)
    expect(await verifyPassword('wrong-password', hash)).toBe(false)
  })
})

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  clearUserCache()
})

const insertLink = async (kind: 'edit' | 'view', fileId: string, createdBy: string | null, slug: string) => {
  await db.insert(links).values({ slug, kind, fileId, createdBy })
  return slug
}
const SLUG1 = 'a'.repeat(21)
const SLUG2 = 'b'.repeat(21)
const auditCount = async (action: string) => (await db.select().from(auditLog).where(eq(auditLog.action, action))).length

describe('manageableLink (update / revoke)', () => {
  it('owner manages any link; creator with edit rights manages own; audits link.update', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await expect(updateShareLink(s.owner, SLUG1, { expiresInDays: 3 })).resolves.toMatchObject({ slug: SLUG1 })
    await expect(updateShareLink(s.editor, SLUG1, { expiresInDays: null })).resolves.toMatchObject({ expiresAt: null })
    expect(await auditCount('link.update')).toBe(2)
  })

  it('a creator who lost edit rights gets 403 on update and revoke', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await db.update(userDriveAccess).set({ canEdit: false }).where(eq(userDriveAccess.userId, s.editor.id))
    clearUserCache()
    await expect(updateShareLink(s.editor, SLUG1, { expiresInDays: 3 })).rejects.toMatchObject({ status: 403 })
    await expect(revokeShareLink(s.editor, SLUG1)).rejects.toMatchObject({ status: 403 })
    await expect(revokeShareLink(s.owner, SLUG1)).resolves.toEqual({ slug: SLUG1 })
  })

  it('someone else\'s link is 403 for a non-owner', async () => {
    await insertLink('view', s.video.id, s.owner.id, SLUG1)
    await expect(revokeShareLink(s.editor, SLUG1)).rejects.toMatchObject({ status: 403 })
  })
})

describe('getLinkTarget creator check', () => {
  it('owner-created and API-key (createdBy null) links work', async () => {
    await insertLink('edit', s.video.id, s.owner.id, SLUG1)
    await insertLink('edit', s.video.id, null, SLUG2)
    await expect(getLinkTarget(SLUG1)).resolves.toMatchObject({ file: { id: s.video.id } })
    await expect(getLinkTarget(SLUG2)).resolves.toMatchObject({ file: { id: s.video.id } })
  })

  it('a link made by an editor works while allowed', async () => {
    await insertLink('edit', s.video.id, s.editor.id, SLUG1)
    await expect(getLinkTarget(SLUG1)).resolves.toMatchObject({ link: { slug: SLUG1 } })
  })

  it('410 when the creator is later suspended', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, s.editor.id))
    clearUserCache()
    await expect(getLinkTarget(SLUG1)).rejects.toMatchObject({ status: 410, message: expect.stringContaining('no longer available') })
  })

  it('410 when the creator\'s Drive access is removed', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await db.delete(userDriveAccess).where(eq(userDriveAccess.userId, s.editor.id))
    clearUserCache()
    await expect(getLinkTarget(SLUG1)).rejects.toMatchObject({ status: 410 })
  })

  it('edit links need write: downgraded creator kills the edit link but not a view link', async () => {
    await insertLink('edit', s.video.id, s.editor.id, SLUG1)
    await insertLink('view', s.video.id, s.editor.id, SLUG2)
    await db.update(userDriveAccess).set({ canEdit: false }).where(eq(userDriveAccess.userId, s.editor.id))
    clearUserCache()
    await expect(getLinkTarget(SLUG1)).rejects.toMatchObject({ status: 410 })
    await expect(getLinkTarget(SLUG2)).resolves.toMatchObject({ link: { slug: SLUG2 } })
  })
})

describe('createShareLink rules', () => {
  it('422 for a password on raw or image links', async () => {
    await expect(createShareLink(s.owner, { fileId: s.image.id, kind: 'raw', password: 'longenough1' })).rejects.toMatchObject({ status: 422 })
    await expect(createShareLink(s.owner, { fileId: s.image.id, kind: 'image', password: 'longenough1' })).rejects.toMatchObject({ status: 422 })
  })

  it('plain repeat click returns the same link', async () => {
    const a = await createShareLink(s.owner, { fileId: s.video.id, kind: 'view' })
    const b = await createShareLink(s.owner, { fileId: s.video.id, kind: 'view' })
    expect(a.created).toBe(true)
    expect(b).toMatchObject({ created: false, slug: a.slug })
  })

  it('409 when a password or expiry is asked for but the active link lacks it', async () => {
    await createShareLink(s.owner, { fileId: s.video.id, kind: 'view' })
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', password: 'longenough1' })).rejects.toMatchObject({ status: 409 })
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', expiresInDays: 7 })).rejects.toMatchObject({ status: 409 })
  })

  it('409 for a different password; same password returns the link', async () => {
    const a = await createShareLink(s.owner, { fileId: s.video.id, kind: 'view', password: 'longenough1' })
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', password: 'otherpassword' })).rejects.toMatchObject({ status: 409 })
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', password: 'longenough1' })).resolves.toMatchObject({ slug: a.slug, created: false })
  })

  it('an expiry within one day of the existing one counts as matching', async () => {
    const a = await createShareLink(s.owner, { fileId: s.video.id, kind: 'view', expiresInDays: 7 })
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', expiresInDays: 7 })).resolves.toMatchObject({ slug: a.slug, created: false })
    // Drift: the stored expiry is a few ms older than a fresh 7-day one, still "matching".
    await db.update(links).set({ expiresAt: new Date(Date.now() + 7 * 86_400_000 - 3_600_000) }).where(eq(links.slug, a.slug))
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', expiresInDays: 7 })).resolves.toMatchObject({ slug: a.slug })
    await expect(createShareLink(s.owner, { fileId: s.video.id, kind: 'view', expiresInDays: 10 })).rejects.toMatchObject({ status: 409 })
  })
})

describe('createShareLinksBulk', () => {
  it('handles a mixed selection and writes one audit row', async () => {
    const existing = await createShareLink(s.editor, { fileId: s.image.id, kind: 'raw' })
    const folderId = s.ready.id
    const missing = '00000000-0000-4000-8000-000000000000'
    const res = await createShareLinksBulk(s.editor, { fileIds: [s.image.id, s.video.id, s.secret.id, s.financeFile.id, folderId, missing], kind: 'raw' })
    // image: reused; video: new; secret in Private folder of editor's Drive A (editor has whole-drive edit) is new too
    expect(res.links.find((l) => l.fileId === s.image.id)?.url).toBe(existing.url)
    expect(res.links.map((l) => l.fileId)).toEqual(expect.arrayContaining([s.image.id, s.video.id, s.secret.id]))
    const byId = Object.fromEntries(res.skipped.map((x) => [x.fileId, x]))
    expect(byId[s.financeFile.id]).toEqual({ fileId: s.financeFile.id, name: null, reason: 'no edit rights' })
    expect(byId[folderId]).toMatchObject({ name: 'Ready', reason: 'not supported for this link type' })
    expect(byId[missing]).toMatchObject({ name: null, reason: 'not found' })
    const rows = await db.select().from(links).where(and(eq(links.kind, 'raw')))
    expect(rows).toHaveLength(3) // 1 existing + video + secret
    expect(await auditCount('link.bulk_create')).toBe(1)
    expect(await auditCount('link.create')).toBe(3) // existing (editor's single create) + video + secret
  })

  it('revokes a dead existing link and issues a fresh one, with per-link audit rows', async () => {
    const old = await createShareLink(s.editor, { fileId: s.video.id, kind: 'view' })
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, s.editor.id))
    clearUserCache()
    const res = await createShareLinksBulk(s.owner, { fileIds: [s.video.id], kind: 'view' })
    expect(res.links).toHaveLength(1)
    expect(res.links[0].url).not.toContain(old.slug)
    const [oldRow] = await db.select().from(links).where(eq(links.slug, old.slug))
    expect(oldRow.revokedAt).not.toBeNull()
    const revoke = await db.select().from(auditLog).where(eq(auditLog.action, 'link.revoke'))
    expect(revoke).toHaveLength(1)
    expect(revoke[0]).toMatchObject({ target: `${s.video.id} creator lost access`, linkSlug: old.slug })
    expect(await auditCount('link.create')).toBe(2) // editor's original + the fresh one
    expect(await auditCount('link.bulk_create')).toBe(1)
  })

  it('a failing link insert rolls back: the dead link is not revoked and nothing is audited', async () => {
    const old = await createShareLink(s.editor, { fileId: s.video.id, kind: 'view' })
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, s.editor.id))
    clearUserCache()
    const creates = await auditCount('link.create')
    vi.mocked(nanoid).mockReturnValueOnce(old.slug as never) // duplicate slug: the insert fails
    await expect(createShareLinksBulk(s.owner, { fileIds: [s.video.id], kind: 'view' })).rejects.toThrow()
    const [oldRow] = await db.select().from(links).where(eq(links.slug, old.slug))
    expect(oldRow.revokedAt).toBeNull()
    expect(await auditCount('link.revoke')).toBe(0)
    expect(await auditCount('link.create')).toBe(creates)
    expect(await auditCount('link.bulk_create')).toBe(0)
  })
})

describe('dead existing link on single create', () => {
  it('is revoked (audited) and replaced instead of returning the dead slug', async () => {
    const old = await createShareLink(s.editor, { fileId: s.video.id, kind: 'view' })
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, s.editor.id))
    clearUserCache()
    const fresh = await createShareLink(s.owner, { fileId: s.video.id, kind: 'view' })
    expect(fresh).toMatchObject({ created: true })
    expect(fresh.slug).not.toBe(old.slug)
    const [oldRow] = await db.select().from(links).where(eq(links.slug, old.slug))
    expect(oldRow.revokedAt).not.toBeNull()
    const revoke = await db.select().from(auditLog).where(eq(auditLog.action, 'link.revoke'))
    expect(revoke[0]).toMatchObject({ target: `${s.video.id} creator lost access`, linkSlug: old.slug })
    await expect(getLinkTarget(fresh.slug)).resolves.toMatchObject({ link: { slug: fresh.slug } })
  })

  it('an owner-created link is still reused', async () => {
    const a = await createShareLink(s.owner, { fileId: s.video.id, kind: 'view' })
    await expect(createShareLink(s.editor, { fileId: s.video.id, kind: 'view' })).resolves.toMatchObject({ slug: a.slug, created: false })
  })
})

describe('creator revoke when the file is unavailable', () => {
  it('may revoke (not update) after the file is trashed', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await db.update(files).set({ trashed: true }).where(eq(files.id, s.video.id))
    await expect(updateShareLink(s.editor, SLUG1, { expiresInDays: 3 })).rejects.toMatchObject({ status: 404 })
    await expect(revokeShareLink(s.editor, SLUG1)).resolves.toEqual({ slug: SLUG1 })
  })

  it('may revoke (not update) when the Drive is disconnected', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await db.update(driveAccounts).set({ status: 'needs_reauth' }).where(eq(driveAccounts.id, s.driveA.id))
    await expect(updateShareLink(s.editor, SLUG1, { expiresInDays: 3 })).rejects.toMatchObject({ status: 409 })
    await expect(revokeShareLink(s.editor, SLUG1)).resolves.toEqual({ slug: SLUG1 })
  })

  it('still cannot revoke after losing edit rights while the file exists', async () => {
    await insertLink('view', s.video.id, s.editor.id, SLUG1)
    await db.update(userDriveAccess).set({ canEdit: false }).where(eq(userDriveAccess.userId, s.editor.id))
    clearUserCache()
    await expect(revokeShareLink(s.editor, SLUG1)).rejects.toMatchObject({ status: 403 })
  })
})
