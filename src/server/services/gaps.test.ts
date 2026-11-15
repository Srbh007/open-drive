// @vitest-environment node
// Purpose: per-Drive canEdit, breadcrumb path, gallery listing, copy within a Drive, key folder names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/google/drive', () => ({
  COMMON_FIELDS: 'id',
  fetchWithToken: vi.fn(async (_d: string, _url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { name: string; parents: string[] }
    return Response.json({ id: `copy-${Math.random().toString(36).slice(2)}`, name: body.name, mimeType: 'image/jpeg', parents: body.parents, version: '1' })
  }),
}))
vi.stubEnv('API_KEY_PEPPER', 'p'.repeat(40))

const { listDrivesForUser } = await import('./drives')
const { folderPath, listGallery, GalleryQuerySchema } = await import('./items')
const { copyFiles } = await import('./file-ops')
const { createApiKey, listApiKeys } = await import('./api-keys')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
})

describe('API gaps closed for the Explorer UI', () => {
  it('reports canEdit per Drive and per grant', async () => {
    expect((await listDrivesForUser(s.owner)).every((d) => d.canEdit)).toBe(true)
    expect((await listDrivesForUser(s.editor)).map((d) => d.canEdit)).toEqual([true])
    expect((await listDrivesForUser(s.viewer)).map((d) => d.canEdit)).toEqual([false])
  })

  it('returns the breadcrumb chain in one call', async () => {
    expect(await folderPath(s.owner, s.reels.id)).toEqual({
      crumbs: [
        { id: s.social.id, name: 'Social Content' },
        { id: s.ready.id, name: 'Ready' },
        { id: s.reels.id, name: 'Reels' },
      ],
      canEdit: true,
    })
    await expect(folderPath(s.viewer, s.financeFile.id)).rejects.toMatchObject({ status: 403 })
  })

  it('lists every photo and video, newest first, only from visible Drives', async () => {
    const { rows, meta } = await listGallery(s.viewer, GalleryQuerySchema.parse({}))
    expect(rows.map((r) => r.name)).toEqual(['reel.mov', 'P-0142_ig_1.mp4', 'banner.jpg'])
    expect(meta.total).toBe(3)
  })

  it('copies a file into another folder of the same Drive and refuses folders and other Drives', async () => {
    const { ids } = await copyFiles(s.owner, [s.image.id], s.inbox.id)
    expect(ids).toHaveLength(1)
    const same = await copyFiles(s.owner, [s.image.id], s.ready.id)
    expect(same.ids).toHaveLength(1)
    await expect(copyFiles(s.owner, [s.ready.id], s.inbox.id)).rejects.toMatchObject({ status: 422 })
    await expect(copyFiles(s.owner, [s.financeFile.id], s.inbox.id)).rejects.toMatchObject({ status: 422 })
    await expect(copyFiles(s.viewer, [s.image.id], s.inbox.id)).rejects.toMatchObject({ status: 403 })
  })

  it('lists API keys with folder names and paths', async () => {
    await createApiKey({ name: 'EG', scopes: ['files:read'], folderIds: [s.ready.id], expiresInDays: 30, rateLimitPerMin: 120 }, s.owner.id)
    const [key] = await listApiKeys()
    expect(key.folders).toEqual([{ id: s.ready.id, name: 'Ready', path: '/Social Content/Ready' }])
  })
})
