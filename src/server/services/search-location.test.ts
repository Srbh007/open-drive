// @vitest-environment node
// Purpose: search results carry the Drive label and the parent folder path (OD-137 phase B).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { addFile } from '@/test/smart'
import { eq } from 'drizzle-orm'
import { files, userFolderAccess, users } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))

const { searchFiles, SearchQuerySchema, toLocatedItems } = await import('./items')
const { userScope } = await import('@/server/access')
const { clearUserCache } = await import('@/server/user-cache')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  clearUserCache()
})

const search = (user: Seed['owner'], text: string) => searchFiles(user, SearchQuerySchema.parse({ q: text }))

describe('searchFiles location', () => {
  it('results carry driveLabel and the folder path from the Drive root', async () => {
    const res = await search(s.owner, 'reel.mov')
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0]).toMatchObject({ id: s.nested.id, driveLabel: 'Marketing', path: '/Social Content/Ready/Reels', parentId: s.reels.id })
    const banner = (await search(s.owner, 'banner')).rows[0]
    expect(banner).toMatchObject({ driveLabel: 'Marketing', path: '/Social Content/Ready' })
  })

  it('a file at the Drive root has path "/" and its own Drive label', async () => {
    const res = await search(s.owner, 'ledger')
    expect(res.rows[0]).toMatchObject({ driveLabel: 'Finance', path: '/' })
  })

  it('a whole-Drive viewer sees the full path', async () => {
    const res = await search(s.viewer, 'reel.mov')
    expect(res.rows[0].path).toBe('/Social Content/Ready/Reels')
  })

  it('a folder-grant user\'s path starts at the granted folder', async () => {
    const [grantee] = await db.insert(users).values({ googleSub: 'g-fg', email: 'fg@example.com', name: 'FG', status: 'approved', role: 'user' }).returning()
    await db.insert(userFolderAccess).values({ userId: grantee.id, folderId: s.ready.id, canEdit: false })
    clearUserCache()
    const res = await search(grantee, 'reel.mov')
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0].path).toBe('/Ready/Reels')
    expect((await search(grantee, 'banner')).rows[0].path).toBe('/Ready')
    expect((await search(grantee, 'salaries')).rows).toHaveLength(0)
  })

  it('a page of rows shares one chain lookup (many files, correct paths)', async () => {
    for (let i = 0; i < 25; i++) await addFile(db, s.driveA.id, { name: `bulk-${i}.txt`, parentProviderId: i % 2 ? 'gReels' : 'gInbox' })
    const res = await search(s.owner, 'bulk-')
    expect(res.rows).toHaveLength(25)
    for (const r of res.rows) expect(r.path).toBe(r.parentId === s.reels.id ? '/Social Content/Ready/Reels' : '/Social Content/Inbox')
  })

  it('the path stops at a trashed ancestor', async () => {
    await db.update(files).set({ trashed: true }).where(eq(files.id, s.ready.id))
    const res = await search(s.owner, 'reel.mov')
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0].path).toBe('/Reels')
  })

  it('toLocatedItems on an empty list is empty', async () => {
    expect(await toLocatedItems([], await userScope(s.owner))).toEqual([])
  })
})
