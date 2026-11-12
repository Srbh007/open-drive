// @vitest-environment node
// Purpose: SSRF guard, webhook signing/retry, API key lifecycle and relay-upload chunk rules.
import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { uploadSessions, webhookDeliveries, webhooks } from '@/server/db/schema'

let db: TestDb
const safePost = vi.fn()
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/ssrf', async (orig) => ({ ...(await orig<typeof import('@/server/ssrf')>()), safePost: (...a: unknown[]) => safePost(...a) }))
vi.mock('@/server/google/upload', () => ({ putChunk: vi.fn(async () => ({ complete: false, receivedBytes: 262_144 })), createResumableSession: vi.fn() }))
vi.stubEnv('API_KEY_PEPPER', 'p'.repeat(40))
vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'))

const { isBlockedAddress, assertSafeUrl } = await import('@/server/ssrf')
const { signPayload, deliverDue, nextAttemptDelayMs } = await import('./webhooks')
const { createApiKey, verifyApiKey, revokeApiKey, rotateApiKey, parseKey } = await import('./api-keys')
const { putRelayChunk } = await import('./uploads')
const { encrypt } = await import('@/server/crypto')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  safePost.mockReset()
})

describe('SSRF guard', () => {
  it('blocks private, loopback, link-local, metadata and mapped addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) {
      expect(isBlockedAddress(ip), ip).toBe(true)
    }
    expect(isBlockedAddress('8.8.8.8')).toBe(false)
    expect(isBlockedAddress('2606:4700::1111')).toBe(false)
  })

  it('accepts only https on 443 without credentials or literal private IPs', () => {
    expect(assertSafeUrl('https://hooks.example.com/x').hostname).toBe('hooks.example.com')
    expect(() => assertSafeUrl('http://hooks.example.com')).toThrow(/HTTPS/)
    expect(() => assertSafeUrl('https://user:pw@hooks.example.com')).toThrow(/credentials/)
    expect(() => assertSafeUrl('https://hooks.example.com:8443')).toThrow(/443/)
    expect(() => assertSafeUrl('https://127.0.0.1/x')).toThrow(/private/)
    expect(() => assertSafeUrl('https://[::1]/x')).toThrow(/private/)
  })
})

describe('webhook delivery', () => {
  it('signs t.body with HMAC-SHA256', () => {
    const sig = signPayload('whsec_x', 1700000000, '{"a":1}')
    expect(sig).toBe(`t=1700000000,v1=${createHmac('sha256', 'whsec_x').update('1700000000.{"a":1}').digest('hex')}`)
  })

  it('delivers, retries with backoff, and marks success', async () => {
    const [hook] = await db.insert(webhooks).values({ url: 'https://hooks.example.com/od', secretEnc: encrypt('whsec_x'), events: ['file.created'], folderId: s.social.id, createdByUser: s.owner.id }).returning()
    const [row] = await db.insert(webhookDeliveries).values({ webhookId: hook.id, payload: { id: 'evt', event: 'file.created' } }).returning()

    safePost.mockResolvedValueOnce({ status: 500, body: '' })
    expect(await deliverDue()).toEqual({ delivered: 0, retried: 1, failed: 0 })
    let [after] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, row.id))
    expect(after).toMatchObject({ state: 'pending', attempts: 1, lastStatus: 500 })
    expect(after.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 50_000)
    expect(safePost.mock.calls[0][2]['x-opendrive-signature']).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)

    await db.update(webhookDeliveries).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(webhookDeliveries.id, row.id))
    safePost.mockResolvedValueOnce({ status: 204, body: '' })
    expect(await deliverDue()).toEqual({ delivered: 1, retried: 0, failed: 0 })
    ;[after] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, row.id))
    expect(after.state).toBe('delivered')
  })

  it('gives up after 24 hours', async () => {
    const [hook] = await db.insert(webhooks).values({ url: 'https://hooks.example.com/od', secretEnc: encrypt('s'), events: ['file.created'], folderId: s.social.id, createdByUser: s.owner.id }).returning()
    await db.insert(webhookDeliveries).values({ webhookId: hook.id, payload: {}, createdAt: new Date(Date.now() - 25 * 3_600_000) })
    safePost.mockRejectedValueOnce(new Error('connect ECONNREFUSED'))
    expect(await deliverDue()).toEqual({ delivered: 0, retried: 0, failed: 1 })
    expect(nextAttemptDelayMs(1)).toBe(60_000)
    expect(nextAttemptDelayMs(20)).toBe(3_600_000)
  })
})

describe('API keys', () => {
  it('is shown once, verifies, and stops working after revoke or expiry', async () => {
    const { apiKey, secret } = await createApiKey({ name: 'EG', scopes: ['files:read'], folderIds: [s.ready.id], expiresInDays: 90, rateLimitPerMin: 120 }, s.owner.id)
    expect(parseKey(secret)).not.toBeNull()
    expect(JSON.stringify(apiKey)).not.toContain(secret.split('_')[3])
    expect((await verifyApiKey(secret))?.id).toBe(apiKey.id)
    expect(await verifyApiKey(secret.slice(0, -1) + (secret.endsWith('0') ? '1' : '0'))).toBeNull()
    expect(await verifyApiKey(secret, new Date(Date.now() + 91 * 86_400_000))).toBeNull()
    await revokeApiKey(apiKey.id)
    expect(await verifyApiKey(secret)).toBeNull()
  })

  it('rotation issues a new secret and revokes the old one', async () => {
    const first = await createApiKey({ name: 'EG', scopes: ['files:read'], folderIds: [s.ready.id], expiresInDays: 30, rateLimitPerMin: 120 }, s.owner.id)
    const second = await rotateApiKey(first.apiKey.id, s.owner.id)
    expect(await verifyApiKey(first.secret)).toBeNull()
    expect((await verifyApiKey(second.secret))?.scopes).toEqual(['files:read'])
  })

  it('refuses folders that are not folders', async () => {
    await expect(createApiKey({ name: 'x', scopes: ['files:read'], folderIds: [s.video.id], expiresInDays: 1, rateLimitPerMin: 1 }, s.owner.id)).rejects.toMatchObject({ status: 422 })
  })
})

describe('relay upload chunks', () => {
  async function session(size = 1_000_000) {
    const [row] = await db
      .insert(uploadSessions)
      .values({ driveAccountId: s.driveA.id, folderId: s.ready.id, parentProviderId: 'gReady', name: 'a.png', mimeType: 'image/png', sizeBytes: size, sessionUrlEnc: encrypt('https://upload.google/x'), createdByUser: s.editor.id, expiresAt: new Date(Date.now() + 60_000) })
      .returning()
    return row
  }
  const actor = () => ({ kind: 'user' as const, user: s.editor })

  it('enforces Content-Range, order and 256 KiB multiples', async () => {
    const up = await session()
    await expect(putRelayChunk(actor(), up.id, null, new ArrayBuffer(10))).rejects.toMatchObject({ status: 400 })
    await expect(putRelayChunk(actor(), up.id, 'bytes 5-14/1000000', new ArrayBuffer(10))).rejects.toMatchObject({ status: 409 })
    await expect(putRelayChunk(actor(), up.id, 'bytes 0-9/1000000', new ArrayBuffer(10))).rejects.toMatchObject({ status: 400 })
    await expect(putRelayChunk(actor(), up.id, 'bytes 0-262143/1000000', new ArrayBuffer(262_144))).resolves.toEqual({ receivedBytes: 262_144, complete: false })
  })

  it('hides other users uploads', async () => {
    const up = await session()
    await expect(putRelayChunk({ kind: 'user', user: s.viewer }, up.id, 'bytes 0-9/1000000', new ArrayBuffer(10))).rejects.toMatchObject({ status: 404 })
  })
})
