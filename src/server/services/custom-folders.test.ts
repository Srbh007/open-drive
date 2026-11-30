// @vitest-environment node
// Purpose: custom folders — create/rename/remove, access, parts, merged listing (OD-137 phase B).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { addFile, fakeCreateFolder } from '@/test/smart'
import { customFolderParts, customFolders, files } from '@/server/db/schema'

let db: TestDb
let userId = ''
const createFolderIn = vi.fn((...a: [string, string, string]) => fakeCreateFolder(() => db)(...a))
const patchFile = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined)
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => ({ user: { id: userId, sv: 0 } })) }))
vi.mock('@/server/services/file-ops', async (orig) => ({
  ...(await orig<typeof import('@/server/services/file-ops')>()),
  createFolderIn: (...a: [string, string, string]) => createFolderIn(...a),
  patchFile: (...a: unknown[]) => patchFile(...a),
}))

const svc = await import('./custom-folders')
const route = await import('@/app/api/v1/custom-folders/route')
const itemsRoute = await import('@/app/api/v1/custom-folders/[id]/items/route')
const { clearUserCache } = await import('@/server/user-cache')
const { createCustomFolder, ensureCustomSubfolder, ensureCustomFolderPart, renameCustomFolder, removeCustomFolder, listCustomFolders, getCustomFolder, listCustomFolderItems, loadCustomFolder } = svc

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  userId = s.owner.id
  createFolderIn.mockClear()
  patchFile.mockClear()
  clearUserCache()
})

const q = (over: Partial<ReturnType<typeof svc.CustomFolderItemsQuerySchema.parse>> = {}) => ({ ...svc.CustomFolderItemsQuerySchema.parse({}), ...over })
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const MIME = 'application/octet-stream'

describe('create', () => {
  it('POST route returns 201 with the folder', async () => {
    const res = await route.POST(new Request('https://drive.example.com/api/v1/custom-folders', { method: 'POST', body: JSON.stringify({ name: 'Launch' }), headers: { 'content-type': 'application/json' } }), ctx({}))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.data).toMatchObject({ name: 'Launch', parentId: null, driveCount: 0 })
    expect(createFolderIn).not.toHaveBeenCalled()
  })

  it('duplicate name is 409, case-insensitive; same name under another parent is fine', async () => {
    const a = await createCustomFolder(s.owner, { name: 'Reels' })
    await expect(createCustomFolder(s.owner, { name: 'reels' })).rejects.toMatchObject({ status: 409 })
    const child = await createCustomFolder(s.owner, { name: 'Reels', parentId: a.id })
    expect(child.parentId).toBe(a.id)
    await expect(createCustomFolder(s.owner, { name: 'REELS', parentId: a.id })).rejects.toMatchObject({ status: 409 })
    // another user may reuse the name at the top level
    await expect(createCustomFolder(s.editor, { name: 'Reels' })).resolves.toMatchObject({ name: 'Reels' })
  })

  it('ensureCustomSubfolder finds or creates (same name, same parent)', async () => {
    const root = await createCustomFolder(s.owner, { name: 'Root' })
    const one = await ensureCustomSubfolder(s.owner, root.id, 'Sub')
    const two = await ensureCustomSubfolder(s.owner, root.id, 'sub')
    expect(two.id).toBe(one.id)
    expect(await db.select().from(customFolders)).toHaveLength(2)
    await expect(ensureCustomSubfolder(s.owner, root.id, 'a/b')).rejects.toMatchObject({ status: 400 })
  })
})

describe('access', () => {
  it('another user gets 404, the owner role sees everyone\'s folders', async () => {
    const mine = await createCustomFolder(s.editor, { name: 'Editor Folder' })
    await expect(loadCustomFolder(s.viewer, mine.id)).rejects.toMatchObject({ status: 404 })
    await expect(getCustomFolder(s.viewer, mine.id)).rejects.toMatchObject({ status: 404 })
    await expect(renameCustomFolder(s.viewer, mine.id, { name: 'x' })).rejects.toMatchObject({ status: 404 })
    await expect(removeCustomFolder(s.viewer, mine.id)).rejects.toMatchObject({ status: 404 })
    await expect(loadCustomFolder(s.owner, mine.id)).resolves.toMatchObject({ id: mine.id })
    expect((await listCustomFolders(s.owner)).map((f) => f.id)).toContain(mine.id)
    expect(await listCustomFolders(s.viewer)).toEqual([])
    expect((await listCustomFolders(s.editor)).map((f) => f.id)).toEqual([mine.id])
  })

  it('a subfolder the owner adds inside someone else\'s folder stays visible to them', async () => {
    const mine = await createCustomFolder(s.editor, { name: 'Shared' })
    const sub = await createCustomFolder(s.owner, { name: 'ByOwner', parentId: mine.id })
    await expect(loadCustomFolder(s.editor, sub.id)).resolves.toMatchObject({ id: sub.id })
  })

  it('the owner list carries createdByName; other users lists do not', async () => {
    await createCustomFolder(s.editor, { name: 'Same' })
    await createCustomFolder(s.owner, { name: 'Same' })
    const list = await listCustomFolders(s.owner)
    expect(list.map((f) => f.createdByName).sort()).toEqual(['Editor', 'Owner'])
    const mine = await listCustomFolders(s.editor)
    expect(mine).toHaveLength(1)
    expect(mine[0].createdByName).toBeUndefined()
  })

  it('getCustomFolder returns subfolders and crumbs root to self', async () => {
    const a = await createCustomFolder(s.owner, { name: 'A' })
    const b = await createCustomFolder(s.owner, { name: 'B', parentId: a.id })
    const c = await createCustomFolder(s.owner, { name: 'C', parentId: b.id })
    const detail = await getCustomFolder(s.owner, b.id)
    expect(detail.crumbs.map((x) => x.name)).toEqual(['A', 'B'])
    expect(detail.subfolders.map((x) => x.id)).toEqual([c.id])
    expect((await listCustomFolders(s.owner)).map((x) => x.name)).toEqual(['A'])
  })
})

describe('parts', () => {
  it('ensureCustomFolderPart creates once on first use and is idempotent', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Parts' })
    const p1 = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    const p2 = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    expect(p2.id).toBe(p1.id)
    expect(p1).toMatchObject({ name: 'Parts', parentProviderId: 'rootA', isFolder: true })
    expect(createFolderIn).toHaveBeenCalledTimes(1)
    expect(await db.select().from(customFolderParts)).toHaveLength(1)
    expect((await listCustomFolders(s.owner))[0].driveCount).toBe(1)
  })

  it('never adopts a same-name root folder: every part is a new folder via createFolderIn', async () => {
    const existing = await addFile(db, s.driveA.id, { name: 'Adopt Me', parentProviderId: 'rootA', isFolder: true, mimeType: 'application/vnd.google-apps.folder' })
    const cf = await createCustomFolder(s.owner, { name: 'Adopt Me' })
    const part = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    expect(part.id).not.toBe(existing.id)
    expect(part).toMatchObject({ name: 'Adopt Me', parentProviderId: 'rootA' })
    expect(createFolderIn).toHaveBeenCalledTimes(1)
    expect((await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)).id).toBe(part.id)
    expect(createFolderIn).toHaveBeenCalledTimes(1)
  })

  it('a subfolder\'s part lives inside its parent\'s part on the same Drive', async () => {
    const root = await createCustomFolder(s.owner, { name: 'Top' })
    const sub = await ensureCustomSubfolder(s.owner, root.id, 'Inner')
    const part = await ensureCustomFolderPart(s.owner, sub.id, s.driveB.id)
    const rootPart = (await db.select().from(customFolderParts).where(and(eq(customFolderParts.customFolderId, root.id), eq(customFolderParts.driveAccountId, s.driveB.id))))[0]
    const [rootFolder] = await db.select().from(files).where(eq(files.id, rootPart.folderId))
    expect(part.parentProviderId).toBe(rootFolder.providerFileId)
  })

  it('recreates the part when its folder was trashed', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Trashy' })
    const first = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    await db.update(files).set({ trashed: true }).where(eq(files.id, first.id))
    const second = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    expect(second.id).not.toBe(first.id)
    expect(await db.select().from(customFolderParts)).toHaveLength(1)
  })

  it('needs whole-Drive write access', async () => {
    const cf = await createCustomFolder(s.viewer, { name: 'V' })
    await expect(ensureCustomFolderPart(s.viewer, cf.id, s.driveA.id)).rejects.toMatchObject({ status: 403 })
    await expect(ensureCustomFolderPart(s.viewer, cf.id, s.driveB.id)).rejects.toMatchObject({ status: 403 })
  })
})

describe('rename and remove', () => {
  it('rename updates the record and calls patchFile per live part', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Old' })
    const pa = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    const pb = await ensureCustomFolderPart(s.owner, cf.id, s.driveB.id)
    await createCustomFolder(s.owner, { name: 'Taken' })
    await expect(renameCustomFolder(s.owner, cf.id, { name: 'taken' })).rejects.toMatchObject({ status: 409 })
    expect(patchFile).not.toHaveBeenCalled()
    const res = await renameCustomFolder(s.owner, cf.id, { name: 'New' })
    expect(res).toMatchObject({ id: cf.id, name: 'New', driveCount: 2 })
    expect(patchFile).toHaveBeenCalledTimes(2)
    const ids = patchFile.mock.calls.map((c) => c[1])
    expect(ids).toEqual(expect.arrayContaining([pa.id, pb.id]))
    expect(patchFile.mock.calls[0][2]).toEqual({ name: 'New' })
  })

  it('a Google failure on a part never undoes the rename', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Old2' })
    await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    patchFile.mockRejectedValueOnce(new Error('google'))
    await expect(renameCustomFolder(s.owner, cf.id, { name: 'New2' })).resolves.toMatchObject({ name: 'New2' })
  })

  it('remove deletes the tree and parts but keeps every files row', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Gone' })
    const sub = await ensureCustomSubfolder(s.owner, cf.id, 'Sub')
    const part = await ensureCustomFolderPart(s.owner, sub.id, s.driveA.id)
    const file = await addFile(db, s.driveA.id, { name: 'keep.txt', parentProviderId: part.providerFileId })
    const deepSub = await ensureCustomSubfolder(s.owner, sub.id, 'Deep')
    const keep = await createCustomFolder(s.owner, { name: 'Keep' })
    const before = (await db.select().from(files)).length
    await expect(removeCustomFolder(s.owner, cf.id)).resolves.toEqual({ id: cf.id })
    const left = await db.select().from(customFolders)
    expect(left.map((r) => r.id)).toEqual([keep.id])
    expect(await db.select().from(customFolderParts)).toEqual([])
    expect(left.some((r) => r.id === deepSub.id)).toBe(false) // parent_id cascade removed the whole subtree
    expect((await db.select().from(files)).length).toBe(before)
    expect((await db.select().from(files).where(eq(files.id, file.id))).length).toBe(1)
  })
})

describe('merged listing', () => {
  async function setup() {
    const cf = await createCustomFolder(s.owner, { name: 'Merged' })
    const pa = await ensureCustomFolderPart(s.owner, cf.id, s.driveA.id)
    const pb = await ensureCustomFolderPart(s.owner, cf.id, s.driveB.id)
    const mk = (drive: string, parent: string, name: string, extra: Partial<typeof files.$inferInsert> = {}) =>
      addFile(db, drive, { name, parentProviderId: parent, mimeType: MIME, ...extra })
    return { cf, pa, pb, mk }
  }

  it('merges two Drives sorted by name with a total count; LocatedFileItem has driveLabel and path', async () => {
    const { cf, pa, pb, mk } = await setup()
    await mk(s.driveA.id, pa.providerFileId, 'b.txt')
    await mk(s.driveB.id, pb.providerFileId, 'a.txt')
    await mk(s.driveA.id, pa.providerFileId, 'd.txt')
    await mk(s.driveB.id, pb.providerFileId, 'c.txt')
    const all = await listCustomFolderItems(s.owner, cf.id, q())
    expect(all.rows.map((r) => r.name)).toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt'])
    expect(all.meta).toMatchObject({ total: 4 })
    expect(all.rows[0]).toMatchObject({ driveLabel: 'Finance', path: '/Merged' })
    expect(all.rows[1]).toMatchObject({ driveLabel: 'Marketing', path: '/Merged' })
    const desc = await listCustomFolderItems(s.owner, cf.id, q({ dir: 'desc' }))
    expect(desc.rows.map((r) => r.name)).toEqual(['d.txt', 'c.txt', 'b.txt', 'a.txt'])
    const page2 = await listCustomFolderItems(s.owner, cf.id, q({ limit: 3, page: 2 }))
    expect(page2.rows.map((r) => r.name)).toEqual(['d.txt'])
    expect(page2.meta).toMatchObject({ total: 4, page: 2, limit: 3 })
  })

  it('sorts by size', async () => {
    const { cf, pa, pb, mk } = await setup()
    await mk(s.driveA.id, pa.providerFileId, 'big', { size: 500 })
    await mk(s.driveB.id, pb.providerFileId, 'small', { size: 5 })
    const res = await listCustomFolderItems(s.owner, cf.id, q({ sort: 'size' }))
    expect(res.rows.map((r) => r.name)).toEqual(['small', 'big'])
  })

  it('excludes trashed files and folders', async () => {
    const { cf, pa, mk } = await setup()
    await mk(s.driveA.id, pa.providerFileId, 'ok.txt')
    await mk(s.driveA.id, pa.providerFileId, 'trashed.txt', { trashed: true })
    await mk(s.driveA.id, pa.providerFileId, 'subdir', { isFolder: true, mimeType: 'application/vnd.google-apps.folder' })
    const res = await listCustomFolderItems(s.owner, cf.id, q())
    expect(res.rows.map((r) => r.name)).toEqual(['ok.txt'])
  })

  it('hides files the viewer cannot see (a part on a Drive they have no access to)', async () => {
    const cf = await createCustomFolder(s.editor, { name: 'EditorMerged' })
    const pa = await ensureCustomFolderPart(s.editor, cf.id, s.driveA.id)
    const hiddenFolder = await addFile(db, s.driveB.id, { name: 'EditorMerged', parentProviderId: 'rootB', isFolder: true, mimeType: 'application/vnd.google-apps.folder' })
    await db.insert(customFolderParts).values({ customFolderId: cf.id, driveAccountId: s.driveB.id, folderId: hiddenFolder.id })
    await addFile(db, s.driveA.id, { name: 'visible.txt', parentProviderId: pa.providerFileId, mimeType: MIME })
    await addFile(db, s.driveB.id, { name: 'hidden.txt', parentProviderId: hiddenFolder.providerFileId, mimeType: MIME })
    const res = await listCustomFolderItems(s.editor, cf.id, q())
    expect(res.rows.map((r) => r.name)).toEqual(['visible.txt'])
    expect(res.meta).toMatchObject({ total: 1 })
  })

  it('no parts gives an empty page; another user gets 404; route works', async () => {
    const cf = await createCustomFolder(s.owner, { name: 'Empty' })
    const res = await listCustomFolderItems(s.owner, cf.id, q())
    expect(res.rows).toEqual([])
    expect(res.meta).toMatchObject({ total: 0 })
    await expect(listCustomFolderItems(s.viewer, cf.id, q())).rejects.toMatchObject({ status: 404 })
    const r = await itemsRoute.GET(new Request(`https://drive.example.com/api/v1/custom-folders/${cf.id}/items`), ctx({ id: cf.id }))
    expect(r.status).toBe(200)
  })
})
