// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { store, ttls } = vi.hoisted(() => ({
  store: new Map<string, string>(),
  ttls: [] as number[],
}))

vi.mock('@/server/ttl-cache', () => ({
  cacheGetOrLoad: vi.fn(async (key: string, load: () => Promise<{ value: string; ttlSeconds: number }>) => {
    if (store.has(key)) return store.get(key)
    const r = await load()
    ttls.push(r.ttlSeconds)
    store.set(key, r.value)
    return r.value
  }),
  cacheDelete: vi.fn(async (key: string) => {
    store.delete(key)
  }),
}))

vi.mock('@/server/crypto', () => ({
  encrypt: (v: string) => 'enc:' + v,
  decrypt: (v: string) => (v.startsWith('enc:') ? v.slice(4) : 'mock-refresh-token'),
}))

const selectLimit = vi.fn().mockResolvedValue([{ id: 'mock-drive-id', status: 'active', refreshTokenEnc: 'enc' }])
const selectWhere = vi.fn(() => ({ limit: selectLimit }))
const updateWhere = vi.fn().mockResolvedValue(undefined)

vi.mock('@/server/db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: selectWhere,
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: updateWhere,
      })),
    })),
  },
}))

import { cacheDelete } from '@/server/ttl-cache'

describe('getAccessToken', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    store.clear()
    ttls.length = 0
    selectWhere.mockClear()
    selectLimit.mockClear()
    updateWhere.mockClear()
    vi.mocked(cacheDelete).mockClear()
    fetchMock.mockClear().mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'mock-access', expires_in: 3600 }),
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  it('refreshes token on cache miss and returns decrypted value', async () => {
    const { getAccessToken } = await import('./tokens')

    const token = await getAccessToken('mock-drive-id')

    expect(token).toBe('mock-access')
    expect(ttls[0]).toBe(3300)
  })

  it('uses the cached value on a second call without a second Google request', async () => {
    const { getAccessToken } = await import('./tokens')

    await getAccessToken('mock-drive-id')
    await getAccessToken('mock-drive-id')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('throws on invalid_grant, marks account for reconnect, and deletes cached token', async () => {
    const { getAccessToken } = await import('./tokens')
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'invalid_grant' }),
    })

    await expect(getAccessToken('mock-drive-id')).rejects.toThrow(/invalid_grant/)

    expect(updateWhere).toHaveBeenCalled()
    expect(cacheDelete).toHaveBeenCalledWith('drive:mock-drive-id:at')
  })
})
