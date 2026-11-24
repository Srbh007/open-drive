// @vitest-environment node
// Purpose: /i/:slug is cached one day at the CDN, not a year (OD-136 A6).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => null) }))
vi.mock('@/server/google/tokens', () => ({ getAccessToken: vi.fn(async () => 'google-token') }))
vi.mock('@/server/ratelimit', () => {
  const limiter = { limit: vi.fn(async () => ({ success: true, reset: Date.now() + 30_000 })) }
  return { apiKeyLimiter: () => limiter, rawLinkLimit: limiter, imageLimit: limiter, linkPageLimit: limiter, uploadLimit: limiter, unlockLimit: limiter }
})
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')
vi.stubEnv('DOWNLOAD_SIGNING_KEY', 'k'.repeat(40))
vi.stubEnv('API_KEY_PEPPER', 'p'.repeat(40))

const { createShareLink } = await import('@/server/services/share-links')
const iRoute = await import('@/app/i/[slug]/route')

let s: Seed
const fetchMock = vi.fn()
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('GET /i/:slug', () => {
  it('sets the one-day cache-control', async () => {
    const link = await createShareLink(s.owner, { fileId: s.image.id, kind: 'image' })
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ start: (c) => { c.enqueue(new Uint8Array([1])); c.close() } }), { status: 200, headers: { 'content-length': '1' } }))
    const res = await iRoute.GET(new Request(`https://drive.example.com/i/${link.slug}.jpg`), { params: Promise.resolve({ slug: `${link.slug}.jpg` }) })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800')
  })
})
