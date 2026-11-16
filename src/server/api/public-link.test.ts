// @vitest-environment node
// Purpose: POST /api/v1/files/:id/public-link — API keys get a permanent /r (or /i) link, only inside their folders,
// and the same URL on repeat calls; /r then serves the bytes with no sign-in (the AI-image → Amazon flow).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { links } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
const afterTasks: (() => unknown)[] = []
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => afterTasks.push(fn) }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => null) }))
vi.mock('@/server/google/tokens', () => ({ getAccessToken: vi.fn(async () => 'google-token') }))
vi.mock('@/server/ratelimit', () => {
  const limiter = { limit: vi.fn(async () => ({ success: true, reset: Date.now() + 30_000 })) }
  return { apiKeyLimiter: () => limiter, rawLinkLimit: limiter, imageLimit: limiter, linkPageLimit: limiter, uploadLimit: limiter, unlockLimit: limiter, createLimiter: () => limiter }
})
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')
vi.stubEnv('API_KEY_PEPPER', 'p'.repeat(40))

const { createApiKey } = await import('@/server/services/api-keys')
const publicLinkRoute = await import('@/app/api/v1/files/[id]/public-link/route')
const rRoute = await import('@/app/r/[slug]/[filename]/route')

let s: Seed
let key: string
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  key = (await createApiKey({ name: 'AI images', scopes: ['files:write', 'links:create'], folderIds: [s.social.id], expiresInDays: 90, rateLimitPerMin: 120 }, s.owner.id)).secret
})
afterEach(() => vi.unstubAllGlobals())

const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const post = (fileId: string, body: unknown, k = key) =>
  publicLinkRoute.POST(
    new Request(`https://drive.example.com/api/v1/files/${fileId}/public-link`, { method: 'POST', headers: { authorization: `Bearer ${k}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    ctx({ id: fileId }),
  )

describe('public-link for API keys', () => {
  it('creates a permanent raw link with the real file name, and returns the same one again', async () => {
    const first = await post(s.image.id, {})
    expect(first.status).toBe(201)
    const a = (await first.json()).data
    expect(a).toMatchObject({ kind: 'raw', created: true, name: 'banner.jpg' })
    expect(a.url).toMatch(/^https:\/\/drive\.example\.com\/r\/[A-Za-z0-9_-]{21}\/banner\.jpg$/)
    const again = (await (await post(s.image.id, { kind: 'raw' })).json()).data
    expect(again).toMatchObject({ url: a.url, created: false })
    const [row] = await db.select().from(links)
    expect(row).toMatchObject({ kind: 'raw', expiresAt: null, createdBy: null })
  })

  it('makes an image link on request', async () => {
    const res = await post(s.image.id, { kind: 'image' })
    expect((await res.json()).data.url).toMatch(/^https:\/\/drive\.example\.com\/i\/[A-Za-z0-9_-]{21}\.jpg$/)
  })

  it('refuses files outside the key folders, folders, keys without links:create, and bad input', async () => {
    expect((await post(s.secret.id, {})).status).toBe(403)
    expect((await post(s.ready.id, {})).status).toBe(422)
    const readOnly = (await createApiKey({ name: 'r', scopes: ['files:read'], folderIds: [s.social.id], expiresInDays: 1, rateLimitPerMin: 120 }, s.owner.id)).secret
    expect((await post(s.image.id, {}, readOnly)).status).toBe(403)
    expect((await post(s.image.id, { kind: 'edit' })).status).toBe(400)
  })

  it('serves the bytes at the raw link without sign-in', async () => {
    const url = new URL((await (await post(s.image.id, {})).json()).data.url)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '3' } })))
    const [, , slug, filename] = url.pathname.split('/')
    const res = await rRoute.GET(new Request(url), ctx({ slug, filename }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
  })
})
