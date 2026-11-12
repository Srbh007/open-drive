// @vitest-environment node
// Purpose: route-level contract tests — envelope, API-key auth, rate limits, /d and /r byte routes (acceptance tests 1–3).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { apiRequestLog } from '@/server/db/schema'

let db: TestDb
let rateOk = true
const afterTasks: (() => unknown)[] = []
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => afterTasks.push(fn) }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => null) }))
vi.mock('@/server/google/tokens', () => ({ getAccessToken: vi.fn(async () => 'google-token') }))
vi.mock('@/server/ratelimit', () => {
  const limiter = { limit: vi.fn(async () => ({ success: rateOk, reset: Date.now() + 30_000 })) }
  return { apiKeyLimiter: () => limiter, rawLinkLimit: limiter, imageLimit: limiter, linkPageLimit: limiter, uploadLimit: limiter, unlockLimit: limiter }
})
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')
vi.stubEnv('DOWNLOAD_SIGNING_KEY', 'k'.repeat(40))
vi.stubEnv('API_KEY_PEPPER', 'p'.repeat(40))
vi.stubEnv('CRON_SECRET', 'cron-secret-123456')

const { createApiKey } = await import('@/server/services/api-keys')
const { createShareLink, revokeShareLink } = await import('@/server/services/share-links')
const { createToken } = await import('@/server/services/signed-links')
const folderRoute = await import('@/app/api/v1/folders/[id]/route')
const folderFilesRoute = await import('@/app/api/v1/folders/[id]/files/route')
const fileRoute = await import('@/app/api/v1/files/[id]/route')
const linksRoute = await import('@/app/api/v1/files/[id]/links/route')
const dRoute = await import('@/app/d/[token]/[filename]/route')
const rRoute = await import('@/app/r/[slug]/[filename]/route')
const cronRoute = await import('@/app/api/v1/cron/cleanup/route')

let s: Seed
let key: string
const fetchMock = vi.fn()

beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  rateOk = true
  afterTasks.length = 0
  key = (await createApiKey({ name: 'EG', scopes: ['files:read', 'links:create'], folderIds: [s.social.id], expiresInDays: 90, rateLimitPerMin: 120 }, s.owner.id)).secret
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const bearer = (k = key) => ({ authorization: `Bearer ${k}` })
const get = (url: string, headers: Record<string, string> = {}) => new Request(`https://drive.example.com${url}`, { headers })

function googleBytes(status: number, headers: Record<string, string>) {
  return new Response(new ReadableStream({ start: (c) => { c.enqueue(new Uint8Array([1, 2, 3])); c.close() } }), { status, headers })
}

describe('API key auth and the standard envelope', () => {
  it('lists the content folder with a read key (acceptance test 1)', async () => {
    const res = await folderFilesRoute.GET(get(`/api/v1/folders/${s.ready.id}/files?limit=10`, bearer()), ctx({ id: s.ready.id }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, error: null, meta: { page: 1, limit: 10, total: 2 } })
    expect(body.data[0]).toMatchObject({ mimeType: 'video/mp4', sizeBytes: 86_822_912, width: 1080, height: 1920, durationSeconds: 31.5 })
    await Promise.all(afterTasks.map((t) => t()))
    const [log] = await db.select().from(apiRequestLog)
    expect(log).toMatchObject({ route: `/api/v1/folders/:id/files`, status: 200, method: 'GET' })
  })

  it('returns 403 for another folder and 401 for bad or missing keys', async () => {
    const other = await folderRoute.GET(get(`/api/v1/folders/${s.privateFolder.id}`, bearer()), ctx({ id: s.privateFolder.id }))
    expect(other.status).toBe(403)
    expect(await other.json()).toMatchObject({ success: false, data: null, error: { code: 'FORBIDDEN' } })
    expect((await folderRoute.GET(get(`/api/v1/folders/${s.ready.id}`, bearer('od_live_aaaaaaaa_' + '0'.repeat(64))), ctx({ id: s.ready.id }))).status).toBe(401)
    expect((await folderRoute.GET(get(`/api/v1/folders/${s.ready.id}`), ctx({ id: s.ready.id }))).status).toBe(401)
  })

  it('answers 429 with Retry-After when the key is over its budget', async () => {
    rateOk = false
    const res = await fileRoute.GET(get(`/api/v1/files/${s.video.id}`, bearer()), ctx({ id: s.video.id }))
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('validates ids and query parameters as VALIDATION errors', async () => {
    const res = await folderFilesRoute.GET(get(`/api/v1/folders/not-a-uuid/files`, bearer()), ctx({ id: 'not-a-uuid' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('VALIDATION')
  })

  it('refuses scopes the key does not have', async () => {
    const writeOnly = (await createApiKey({ name: 'w', scopes: ['files:write'], folderIds: [s.social.id], expiresInDays: 1, rateLimitPerMin: 120 }, s.owner.id)).secret
    expect((await fileRoute.GET(get(`/api/v1/files/${s.video.id}`, bearer(writeOnly)), ctx({ id: s.video.id }))).status).toBe(403)
  })

  it('protects cron routes with the cron secret', async () => {
    expect((await cronRoute.GET(get('/api/v1/cron/cleanup'), ctx({}))).status).toBe(401)
    expect((await cronRoute.GET(get('/api/v1/cron/cleanup', { authorization: 'Bearer cron-secret-123456' }), ctx({}))).status).toBe(200)
  })
})

describe('signed /d links (acceptance tests 2 and 3)', () => {
  it('creates a link that serves raw bytes with type, length and ranges', async () => {
    const created = await linksRoute.POST(new Request(`https://drive.example.com/api/v1/files/${s.video.id}/links`, { method: 'POST', headers: bearer(), body: JSON.stringify({ expiresInSeconds: 3600 }) }), ctx({ id: s.video.id }))
    expect(created.status).toBe(201)
    const { data } = await created.json()
    const url = new URL(data.url)
    const [, , token, name] = url.pathname.split('/')
    expect(name).toBe('P-0142_ig_1.mp4')

    const head = await dRoute.HEAD(new Request(data.url, { method: 'HEAD' }), ctx({ token, filename: name }))
    expect(head.status).toBe(200)
    expect(head.headers.get('content-type')).toBe('video/mp4')
    expect(head.headers.get('content-length')).toBe('86822912')
    expect(head.headers.get('accept-ranges')).toBe('bytes')
    expect(head.headers.get('x-robots-tag')).toContain('noindex')
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(googleBytes(206, { 'content-length': '3', 'content-range': 'bytes 0-2/86822912' }))
    const ranged = await dRoute.GET(new Request(data.url, { headers: { range: 'bytes=0-2' } }), ctx({ token, filename: name }))
    expect(ranged.status).toBe(206)
    expect(ranged.headers.get('content-range')).toBe('bytes 0-2/86822912')
    expect(fetchMock.mock.calls[0][1].headers.Range).toBe('bytes=0-2')
    expect(fetchMock.mock.calls[0][0]).toContain('alt=media')
  })

  it('returns plain 403 for expired or tampered tokens', async () => {
    const expired = createToken(s.video.id, new Date(Date.now() - 1000))
    const res = await dRoute.GET(get(`/d/${expired}/x.mp4`), ctx({ token: expired, filename: 'x.mp4' }))
    expect(res.status).toBe(403)
    expect(res.headers.get('content-type')).toContain('text/plain')
    const forged = createToken(s.secret.id, new Date(Date.now() + 60_000)).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))
    expect((await dRoute.GET(get(`/d/${forged}/x`), ctx({ token: forged, filename: 'x' }))).status).toBe(403)
  })

  it('refuses links for files outside the key folders', async () => {
    const res = await linksRoute.POST(new Request(`https://drive.example.com/api/v1/files/${s.secret.id}/links`, { method: 'POST', headers: bearer(), body: '{}' }), ctx({ id: s.secret.id }))
    expect(res.status).toBe(403)
  })
})

describe('public raw /r links (prd F23)', () => {
  it('serves any file to anyone, with ranges, and 410 after revoke', async () => {
    const link = await createShareLink(s.owner, { fileId: s.secret.id, kind: 'raw' })
    const name = 'salaries.xlsx'
    fetchMock.mockResolvedValueOnce(googleBytes(200, { 'content-length': '3' }))
    const res = await rRoute.GET(get(`/r/${link.slug}/${name}`), ctx({ slug: link.slug, filename: name }))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))

    await revokeShareLink(s.owner, link.slug)
    expect((await rRoute.GET(get(`/r/${link.slug}/${name}`), ctx({ slug: link.slug, filename: name }))).status).toBe(410)
    expect((await rRoute.GET(get(`/r/${'x'.repeat(21)}/a.jpg`), ctx({ slug: 'x'.repeat(21), filename: 'a.jpg' }))).status).toBe(404)
  })

  it('exports Google Sheets to xlsx and never caches raw links', async () => {
    const sheet = await createShareLink(s.owner, { fileId: s.sheet.id, kind: 'raw' })
    fetchMock.mockResolvedValueOnce(googleBytes(200, {}))
    const res = await rRoute.GET(get(`/r/${sheet.slug}/Plan.xlsx`), ctx({ slug: sheet.slug, filename: 'Plan.xlsx' }))
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls[0][0]).toContain('/export?mimeType=')
    expect(res.headers.get('content-disposition')).toContain('Plan.xlsx')

    const image = await createShareLink(s.owner, { fileId: s.image.id, kind: 'raw' })
    fetchMock.mockResolvedValueOnce(googleBytes(200, { 'content-length': '3' }))
    const img = await rRoute.GET(get(`/r/${image.slug}/banner.jpg`), ctx({ slug: image.slug, filename: 'banner.jpg' }))
    expect(img.headers.get('cache-control')).toBe('private, no-store')
  })

  it('does not serve share links of other kinds through /r', async () => {
    const view = await createShareLink(s.owner, { fileId: s.image.id, kind: 'view' })
    expect((await rRoute.GET(get(`/r/${view.slug}/banner.jpg`), ctx({ slug: view.slug, filename: 'banner.jpg' }))).status).toBe(404)
  })
})
