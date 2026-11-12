// Purpose: production-server smoke test without Google or a database — public routes, auth errors, contract, headers.
import { test, expect } from '@playwright/test'

test('login page is public and noindex', async ({ request }) => {
  const res = await request.get('/login')
  expect(res.status()).toBe(200)
  expect(res.headers()['x-robots-tag']).toContain('noindex')
  expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
})

test('portal pages redirect a signed-out visitor to login', async ({ request }) => {
  const res = await request.get('/settings', { maxRedirects: 0 })
  expect(res.status()).toBe(307)
  expect(res.headers()['location']).toContain('/login')
})

test('API answers 401 JSON in the standard envelope, never a redirect', async ({ request }) => {
  const res = await request.get('/api/v1/me', { maxRedirects: 0 })
  expect(res.status()).toBe(401)
  expect(await res.json()).toMatchObject({ success: false, data: null, error: { code: 'UNAUTHENTICATED' } })
})

test('a malformed API key is rejected', async ({ request }) => {
  const res = await request.get('/api/v1/folders/00000000-0000-4000-8000-000000000000', { headers: { Authorization: 'Bearer nope' } })
  expect(res.status()).toBe(401)
})

test('tampered signed link is a plain 403', async ({ request }) => {
  const res = await request.get('/d/not-a-token/video.mp4')
  expect(res.status()).toBe(403)
  expect(res.headers()['content-type']).toContain('text/plain')
})

test('the OpenAPI contract is served', async ({ request }) => {
  const res = await request.get('/api/v1/openapi.json')
  expect(res.status()).toBe(200)
  const spec = await res.json()
  expect(Object.keys(spec.paths)).toContain('/api/v1/files/{fileId}/links')
})

test('robots.txt disallows everything', async ({ request }) => {
  expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /')
})
