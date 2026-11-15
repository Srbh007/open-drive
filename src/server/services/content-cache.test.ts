// @vitest-environment node
// Purpose: prd F27 — the viewer URL may be cached by the browser only when it names the current file version and
// the signed-in person; any other request stays uncacheable, so edits and other users always reach the server.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { files } from '@/server/db/schema'

let db: TestDb
let sessionUserId: string | null = null
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => (sessionUserId ? { user: { id: sessionUserId, sv: 0 } } : null)) }))
vi.mock('@/server/google/tokens', () => ({ getAccessToken: vi.fn(async () => 'google-token') }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

const contentRoute = await import('@/app/api/v1/files/[id]/content/route')
const { toFileItems } = await import('@/server/services/items')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  sessionUserId = s.owner.id
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-length': '3' } })))
})

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const get = (url: string) => new Request(`https://drive.example.com${url}`)

describe('viewer content caching', () => {
  it('lets the browser keep the bytes for 10 minutes for the current version and the signed-in user', async () => {
    const res = await contentRoute.GET(get(`/api/v1/files/${s.image.id}/content?v=1&u=${s.owner.id}`), ctx(s.image.id))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, max-age=600')
  })

  it('is not cacheable for an old version, another user id, or a plain URL', async () => {
    for (const q of [`?v=0&u=${s.owner.id}`, `?v=1&u=${s.viewer.id}`, '', '?v=1']) {
      const res = await contentRoute.GET(get(`/api/v1/files/${s.image.id}/content${q}`), ctx(s.image.id))
      expect(res.headers.get('cache-control'), q).toBe('private, max-age=0')
    }
  })

  it('still checks access for every request (a cache-friendly URL is no key)', async () => {
    sessionUserId = s.viewer.id
    const res = await contentRoute.GET(get(`/api/v1/files/${s.financeFile.id}/content?v=1&u=${s.viewer.id}`), ctx(s.financeFile.id))
    expect([403, 404]).toContain(res.status)
  })
})

describe('parent lookup', () => {
  it('resolves parents per Drive (same Google id in two Drives never mixes)', async () => {
    // A Drive B file whose Google parent id happens to equal a Drive A folder's id: no parent in Drive B.
    const [stray] = await db.insert(files).values({ driveAccountId: s.driveB.id, name: 'x.txt', providerFileId: 'gStray', parentProviderId: 'gReady', mimeType: 'text/plain', size: 1 }).returning()
    const items = await toFileItems([s.video, s.nested, stray])
    expect(items.find((i) => i.id === s.video.id)?.parentId).toBe(s.ready.id)
    expect(items.find((i) => i.id === s.nested.id)?.parentId).toBe(s.reels.id)
    expect(items.find((i) => i.id === stray.id)?.parentId).toBeNull()
  })
})
