// @vitest-environment node
// Purpose: prd F24 acceptance — a person with only folder grants sees and changes nothing outside them.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { auditLog, userFolderAccess, users } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

const { loadFileForActor } = await import('@/server/access')
const { listItems, ItemsQuerySchema, searchFiles, SearchQuerySchema, listGallery, GalleryQuerySchema, folderPath } = await import('./items')
const { listDrivesForUser, dashboardFor } = await import('./drives')
const { createShareLink } = await import('./share-links')
const { createFolder, moveFiles } = await import('./file-ops')
const { setFolderAccess, getFolderAccess } = await import('./users')

let s: Seed
let ravi: typeof users.$inferSelect
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  ;[ravi] = await db.insert(users).values({ googleSub: 'g-ravi', email: 'ravi@example.com', name: 'Ravi', status: 'approved', role: 'user' }).returning()
  await setFolderAccess(s.owner, ravi.id, [{ folderId: s.ready.id, canEdit: false }])
})

const items = (raw: Record<string, string> = {}) => ItemsQuerySchema.parse(raw)
const actor = () => ({ kind: 'user' as const, user: ravi })

describe('per-folder access (prd F24)', () => {
  it('shows the Drive, but only the granted folder at its root, and hides storage numbers', async () => {
    const drives = await listDrivesForUser(ravi)
    expect(drives).toHaveLength(1)
    expect(drives[0]).toMatchObject({ id: s.driveA.id, access: 'folders', canEdit: false, quotaTotal: null })
    expect((await listItems(ravi, s.driveA.id, items())).rows.map((r) => r.name)).toEqual(['Ready'])
    await expect(listItems(ravi, s.driveB.id, items())).rejects.toMatchObject({ status: 403 })
  })

  it('opens everything inside the granted folder at any depth, nothing outside (IDOR)', async () => {
    expect((await listItems(ravi, s.driveA.id, items({ parent: s.ready.id }))).rows.map((r) => r.name).sort()).toEqual(['P-0142_ig_1.mp4', 'Reels', 'banner.jpg'])
    await expect(loadFileForActor(actor(), s.nested.id, 'read')).resolves.toMatchObject({ id: s.nested.id })
    await expect(loadFileForActor(actor(), s.secret.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(loadFileForActor(actor(), s.inbox.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(listItems(ravi, s.driveA.id, items({ parent: s.social.id }))).rejects.toMatchObject({ status: 403 })
  })

  it('breadcrumbs start at the granted folder', async () => {
    expect(await folderPath(ravi, s.reels.id)).toEqual({ crumbs: [{ id: s.ready.id, name: 'Ready' }, { id: s.reels.id, name: 'Reels' }], canEdit: false })
  })

  it('search, gallery and recent files never leak files outside the grant', async () => {
    expect((await searchFiles(ravi, SearchQuerySchema.parse({ q: 'a' }))).rows.map((r) => r.name)).not.toContain('salaries.xlsx')
    expect((await searchFiles(ravi, SearchQuerySchema.parse({ q: 'salaries' }))).rows).toEqual([])
    expect((await listGallery(ravi, GalleryQuerySchema.parse({}))).rows.map((r) => r.name).sort()).toEqual(['P-0142_ig_1.mp4', 'banner.jpg', 'reel.mov'])
    expect((await dashboardFor(ravi)).recentFiles.map((r) => r.name)).not.toContain('salaries.xlsx')
  })

  it('read-only grant blocks writes; can-edit grant allows writes inside but not at the Drive root', async () => {
    await expect(createShareLink(ravi, { fileId: s.image.id, kind: 'raw' })).rejects.toMatchObject({ status: 403 })
    await setFolderAccess(s.owner, ravi.id, [{ folderId: s.ready.id, canEdit: true }])
    await expect(createShareLink(ravi, { fileId: s.image.id, kind: 'raw' })).resolves.toMatchObject({ kind: 'raw' })
    expect((await folderPath(ravi, s.ready.id)).canEdit).toBe(true)
    await expect(createFolder(ravi, { driveId: s.driveA.id, name: 'Top' })).rejects.toMatchObject({ status: 403 })
    await expect(moveFiles(ravi, [s.image.id], null)).rejects.toMatchObject({ status: 403 })
    await expect(moveFiles(ravi, [s.image.id], s.privateFolder.id)).rejects.toMatchObject({ status: 403 })
  })

  it('a person with a read-only Drive grant gets edit rights inside a folder granted with can-edit', async () => {
    // Rewritten for v3: roles no longer cap edit rights; only grants decide.
    await setFolderAccess(s.owner, s.viewer.id, [{ folderId: s.ready.id, canEdit: true }])
    await expect(createShareLink(s.viewer, { fileId: s.image.id, kind: 'raw' })).resolves.toMatchObject({ kind: 'raw' })
    expect((await folderPath(s.viewer, s.ready.id)).canEdit).toBe(true)
    await expect(createFolder(s.viewer, { driveId: s.driveA.id, name: 'Top' })).rejects.toMatchObject({ status: 403 })
  })

  it('nested grants show only the outer folder at the root; a person with no grants sees nothing', async () => {
    await setFolderAccess(s.owner, ravi.id, [{ folderId: s.social.id, canEdit: false }, { folderId: s.reels.id, canEdit: true }])
    expect((await listItems(ravi, s.driveA.id, items())).rows.map((r) => r.name)).toEqual(['Social Content'])
    expect((await folderPath(ravi, s.reels.id)).canEdit).toBe(true)
    await setFolderAccess(s.owner, ravi.id, [])
    expect(await listDrivesForUser(ravi)).toEqual([])
    expect((await searchFiles(ravi, SearchQuerySchema.parse({ q: 'a' }))).rows).toEqual([])
  })

  it('grants are validated, listed with paths, audited, and removed with the folder', async () => {
    await expect(setFolderAccess(s.owner, ravi.id, [{ folderId: s.video.id, canEdit: false }])).rejects.toMatchObject({ status: 422 })
    expect(await getFolderAccess(s.owner, ravi.id)).toEqual([{ folderId: s.ready.id, name: 'Ready', path: '/Social Content/Ready', driveId: s.driveA.id, driveLabel: 'Marketing', canEdit: false, trashed: false }])
    expect((await db.select().from(auditLog).where(eq(auditLog.action, 'user.folder_access'))).length).toBeGreaterThan(0)
    const { files } = await import('@/server/db/schema')
    await db.delete(files).where(eq(files.id, s.reels.id))
    await db.delete(files).where(eq(files.id, s.ready.id))
    expect(await db.select().from(userFolderAccess).where(eq(userFolderAccess.userId, ravi.id))).toEqual([])
  })
})
