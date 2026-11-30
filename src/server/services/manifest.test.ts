// @vitest-environment node
// Purpose: ZIP manifests for real and custom folders (OD-137 D7, phase B).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { addFile, fakeCreateFolder } from '@/test/smart'
import { customFolderParts, userFolderAccess, users } from '@/server/db/schema'

let db: TestDb
let userId = ''
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => ({ user: { id: userId, sv: 0 } })) }))
vi.mock('@/server/services/file-ops', async (orig) => ({
  ...(await orig<typeof import('@/server/services/file-ops')>()),
  createFolderIn: (...a: [string, string, string]) => fakeCreateFolder(() => db)(...a),
  patchFile: vi.fn(),
}))

const { folderManifest, customFolderManifest, ManifestQuerySchema } = await import('./manifest')
const { createCustomFolder, ensureCustomFolderPart, ensureCustomSubfolder } = await import('./custom-folders')
const folderRoute = await import('@/app/api/v1/folders/[id]/manifest/route')
const customRoute = await import('@/app/api/v1/custom-folders/[id]/manifest/route')
const { clearUserCache } = await import('@/server/user-cache')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  userId = s.owner.id
  clearUserCache()
})

const q = (over: Partial<{ page: number; limit: number }> = {}) => ({ ...ManifestQuerySchema.parse({}), ...over })
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const FOLDER = 'application/vnd.google-apps.folder'
const paths = (r: { rows: { path: string }[] }) => r.rows.map((x) => x.path)

describe('folderManifest', () => {
  it('lists a nested real folder with relative paths; native Sheets get an export extension', async () => {
    const res = await folderManifest(s.owner, s.social.id, q())
    expect(paths(res)).toEqual(['Inbox/Plan.xlsx', 'Ready/banner.jpg', 'Ready/P-0142_ig_1.mp4', 'Ready/Reels/reel.mov'].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())))
    expect(res.meta).toMatchObject({ total: 4 })
    const sheet = res.rows.find((r) => r.fileId === s.sheet.id)
    expect(sheet).toMatchObject({ path: 'Inbox/Plan.xlsx', exportExt: 'xlsx', mimeType: 'application/vnd.google-apps.spreadsheet' })
    const video = res.rows.find((r) => r.fileId === s.video.id)
    expect(video).toMatchObject({ exportExt: null, size: 86_822_912 })
  })

  it('Docs and Slides export as docx/pptx; an existing extension is not doubled; unsupported native types are skipped', async () => {
    await addFile(db, s.driveA.id, { name: 'Brief', parentProviderId: 'gInbox', mimeType: 'application/vnd.google-apps.document' })
    await addFile(db, s.driveA.id, { name: 'Deck.pptx', parentProviderId: 'gInbox', mimeType: 'application/vnd.google-apps.presentation' })
    await addFile(db, s.driveA.id, { name: 'Form', parentProviderId: 'gInbox', mimeType: 'application/vnd.google-apps.form' })
    await addFile(db, s.driveA.id, { name: 'Shortcut', parentProviderId: 'gInbox', mimeType: 'application/vnd.google-apps.shortcut' })
    const res = await folderManifest(s.owner, s.inbox.id, q())
    expect(paths(res)).toEqual(['Brief.docx', 'Deck.pptx', 'Plan.xlsx'])
    expect(res.rows.find((r) => r.path === 'Brief.docx')?.exportExt).toBe('docx')
    expect(res.meta).toMatchObject({ total: 3 })
  })

  it('excludes trashed files and trashed folders', async () => {
    await addFile(db, s.driveA.id, { name: 'gone.txt', parentProviderId: 'gReady', trashed: true })
    const dead = await addFile(db, s.driveA.id, { name: 'Dead', parentProviderId: 'gReady', isFolder: true, mimeType: FOLDER, trashed: true, providerFileId: 'gDead' })
    await addFile(db, s.driveA.id, { name: 'inside.txt', parentProviderId: dead.providerFileId })
    const res = await folderManifest(s.owner, s.ready.id, q())
    expect(paths(res)).toEqual(['banner.jpg', 'P-0142_ig_1.mp4', 'Reels/reel.mov'].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())))
  })

  it('duplicate names in one folder get a number before the extension', async () => {
    await addFile(db, s.driveA.id, { name: 'banner.jpg', parentProviderId: 'gReady' })
    await addFile(db, s.driveA.id, { name: 'banner.jpg', parentProviderId: 'gReady' })
    const res = await folderManifest(s.owner, s.ready.id, q())
    const banners = paths(res).filter((p) => p.toLowerCase().startsWith('banner'))
    expect(banners).toHaveLength(3)
    expect(new Set(banners.map((p) => p.toLowerCase())).size).toBe(3)
    expect(banners).toContain('banner.jpg')
    expect(banners.filter((p) => /^banner \(\d+\)\.jpg$/.test(p))).toHaveLength(2)
  })

  it('sanitises unsafe characters, trailing dots and reserved names', async () => {
    const odd = await addFile(db, s.driveA.id, { name: 'What? <ok>', parentProviderId: 'gInbox', isFolder: true, mimeType: FOLDER, providerFileId: 'gOdd' })
    await addFile(db, s.driveA.id, { name: 'a:b|c*"d.txt', parentProviderId: odd.providerFileId })
    await addFile(db, s.driveA.id, { name: 'con.txt', parentProviderId: odd.providerFileId })
    await addFile(db, s.driveA.id, { name: 'name... ', parentProviderId: odd.providerFileId })
    const res = await folderManifest(s.owner, s.inbox.id, q())
    const odds = paths(res).filter((p) => p.startsWith('What'))
    expect(odds).toEqual(expect.arrayContaining(['What_ _ok_/a_b_c__d.txt', 'What_ _ok_/_con.txt', 'What_ _ok_/name']))
    for (const p of paths(res)) expect(p).not.toMatch(/[<>:"\\|?*]/)
  })

  it('pages with a stable order and a total', async () => {
    const p1 = await folderManifest(s.owner, s.social.id, q({ limit: 3, page: 1 }))
    const p2 = await folderManifest(s.owner, s.social.id, q({ limit: 3, page: 2 }))
    expect(p1.rows).toHaveLength(3)
    expect(p2.rows).toHaveLength(1)
    expect(p1.meta).toMatchObject({ total: 4, page: 1, limit: 3 })
    const all = await folderManifest(s.owner, s.social.id, q())
    expect([...paths(p1), ...paths(p2)]).toEqual(paths(all))
  })

  it('numbering stays unique across pages', async () => {
    for (let i = 0; i < 3; i++) await addFile(db, s.driveA.id, { name: 'same.txt', parentProviderId: 'gInbox' })
    const a = await folderManifest(s.owner, s.inbox.id, q({ limit: 2, page: 1 }))
    const b = await folderManifest(s.owner, s.inbox.id, q({ limit: 2, page: 2 }))
    const all = [...paths(a), ...paths(b)]
    expect(new Set(all.map((p) => p.toLowerCase())).size).toBe(all.length)
  })

  it('a folder-grant user sees only what the grant covers; others are refused', async () => {
    const [grantee] = await db.insert(users).values({ googleSub: 'g-fg', email: 'fg@example.com', name: 'FG', status: 'approved', role: 'user' }).returning()
    await db.insert(userFolderAccess).values({ userId: grantee.id, folderId: s.ready.id, canEdit: false })
    clearUserCache()
    const res = await folderManifest(grantee, s.ready.id, q())
    expect(paths(res)).toEqual(['banner.jpg', 'P-0142_ig_1.mp4', 'Reels/reel.mov'].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())))
    await expect(folderManifest(grantee, s.social.id, q())).rejects.toMatchObject({ status: 403 })
    await expect(folderManifest(grantee, s.privateFolder.id, q())).rejects.toMatchObject({ status: 403 })
    await expect(folderManifest(s.viewer, s.financeFile.id, q())).rejects.toBeDefined()
  })

  it('route: GET returns entries with paging meta; limit above 1000 is a 400', async () => {
    const ok = await folderRoute.GET(new Request(`https://drive.example.com/api/v1/folders/${s.social.id}/manifest?limit=2`), ctx({ id: s.social.id }))
    expect(ok.status).toBe(200)
    const body = await ok.json()
    expect(body.data).toHaveLength(2)
    expect(body.meta).toMatchObject({ total: 4, limit: 2 })
    const bad = await folderRoute.GET(new Request(`https://drive.example.com/api/v1/folders/${s.social.id}/manifest?limit=5000`), ctx({ id: s.social.id }))
    expect(bad.status).toBe(400)
  })
})

describe('names across pages', () => {
  it('same-name files stay unique with limit 1 (one page per file)', async () => {
    for (let i = 0; i < 3; i++) await addFile(db, s.driveA.id, { name: 'same.txt', parentProviderId: 'gInbox' })
    const total = (await folderManifest(s.owner, s.inbox.id, q())).meta.total
    const got: string[] = []
    for (let page = 1; page <= total; page++) got.push(...paths(await folderManifest(s.owner, s.inbox.id, q({ limit: 1, page }))))
    expect(got).toHaveLength(total)
    expect(new Set(got.map((p) => p.toLowerCase())).size).toBe(total)
    expect(got.filter((p) => /^same( \(\d+\))?\.txt$/.test(p))).toHaveLength(3)
    expect(got).toEqual(paths(await folderManifest(s.owner, s.inbox.id, q())))
  })

  it('names that clean to the same thing are numbered across pages ("a:b" and "a_b")', async () => {
    await addFile(db, s.driveA.id, { name: 'a:b.txt', parentProviderId: 'gInbox' })
    await addFile(db, s.driveA.id, { name: 'a_b.txt', parentProviderId: 'gInbox' })
    const got: string[] = []
    for (let page = 1; page <= 3; page++) got.push(...paths(await folderManifest(s.owner, s.inbox.id, q({ limit: 1, page }))))
    expect(new Set(got.map((p) => p.toLowerCase())).size).toBe(3)
    expect(got.filter((p) => p.startsWith('a_b')).length).toBe(2)
  })

  it('a numbered name that collides with a real file gets a short id suffix', async () => {
    await addFile(db, s.driveA.id, { name: 'x.txt', parentProviderId: 'gReels' })
    await addFile(db, s.driveA.id, { name: 'x.txt', parentProviderId: 'gReels' })
    await addFile(db, s.driveA.id, { name: 'x (1).txt', parentProviderId: 'gReels' })
    const res = await folderManifest(s.owner, s.reels.id, q())
    const xs = paths(res).filter((p) => p.startsWith('x'))
    expect(xs).toHaveLength(3)
    expect(new Set(xs.map((p) => p.toLowerCase())).size).toBe(3)
    expect(xs).toContain('x.txt')
    expect(xs).toContain('x (1).txt')
    expect(xs.filter((p) => /^x \(1\) ~[0-9a-f]{8}\.txt$/.test(p))).toHaveLength(1)
  })
})

describe('customFolderManifest', () => {
  it('spans two Drives; custom subfolders are ZIP folders; no double counting', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Proj' })
    const sub = await ensureCustomSubfolder(s.owner, cf.id, 'Sub')
    const pa = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    const pb = await ensureCustomFolderPart(s.owner, cf.id, s.driveB.id)
    const sa = await ensureCustomFolderPart(s.owner, sub.id, s.driveA.id)
    await addFile(db, s.driveA.id, { name: 'a.txt', parentProviderId: pa.providerFileId, size: 3 })
    await addFile(db, s.driveB.id, { name: 'b.txt', parentProviderId: pb.providerFileId, size: 4 })
    await addFile(db, s.driveA.id, { name: 's.txt', parentProviderId: sa.providerFileId })
    await addFile(db, s.driveA.id, { name: 'trashed.txt', parentProviderId: pa.providerFileId, trashed: true })
    const res = await customFolderManifest(s.owner, cf.id, q())
    expect(paths(res)).toEqual(['a.txt', 'b.txt', 'Sub/s.txt'])
    expect(res.meta).toMatchObject({ total: 3 })
    expect(res.rows.find((r) => r.path === 'b.txt')).toMatchObject({ size: 4 })
    const route = await customRoute.GET(new Request(`https://drive.example.com/api/v1/custom-folders/${cf.id}/manifest`), ctx({ id: cf.id }))
    expect(route.status).toBe(200)
    expect((await route.json()).data).toHaveLength(3)
  })

  it('numbers duplicates that come from two Drives with the same name in one folder', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Dups' })
    const pa = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    const pb = await ensureCustomFolderPart(s.owner, cf.id, s.driveB.id)
    await addFile(db, s.driveA.id, { name: 'x.txt', parentProviderId: pa.providerFileId })
    await addFile(db, s.driveB.id, { name: 'x.txt', parentProviderId: pb.providerFileId })
    const res = await customFolderManifest(s.owner, cf.id, q())
    expect(new Set(paths(res).map((p) => p.toLowerCase())).size).toBe(2)
  })

  it('per-file access applies and another user gets 404', async () => {
    const cf = await createCustomFolder(s.editor, { name: 'Ed' })
    const pa = await ensureCustomFolderPart(s.editor, cf.id, s.driveA.id)
    const hidden = await addFile(db, s.driveB.id, { name: 'Ed', parentProviderId: 'rootB', isFolder: true, mimeType: FOLDER })
    await db.insert(customFolderParts).values({ customFolderId: cf.id, driveAccountId: s.driveB.id, folderId: hidden.id })
    await addFile(db, s.driveA.id, { name: 'seen.txt', parentProviderId: pa.providerFileId })
    await addFile(db, s.driveB.id, { name: 'unseen.txt', parentProviderId: hidden.providerFileId })
    expect(paths(await customFolderManifest(s.editor, cf.id, q()))).toEqual(['seen.txt'])
    expect(paths(await customFolderManifest(s.owner, cf.id, q()))).toEqual(['seen.txt', 'unseen.txt'])
    await expect(customFolderManifest(s.viewer, cf.id, q())).rejects.toMatchObject({ status: 404 })
  })
})
