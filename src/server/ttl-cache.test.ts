// @vitest-environment node
// Purpose: TTL store (OD-130) — memory + Postgres layers, expiry, single-flight loads, purge.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { cacheEntries, rateLimits } from '@/server/db/schema'

let db: TestDb

vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))

const { cacheGet, cacheSet, cacheDelete, cacheGetOrLoad, purgeExpiredStore, clearMemoryCache, MEMORY_MAX_ENTRIES } =
  await import('@/server/ttl-cache')

beforeEach(async () => {
  db = await createTestDb()
  clearMemoryCache()
})

describe('cacheGet', () => {
  it('returns null for a missing key', async () => {
    expect(await cacheGet('missing')).toBeNull()
  })
})

describe('cacheSet / cacheGet round-trip', () => {
  it('stores a value in memory and returns it', async () => {
    await cacheSet('k', 'v', 60)
    expect(await cacheGet('k')).toBe('v')
  })

  it('survives clearMemoryCache by falling back to Postgres', async () => {
    await cacheSet('k', 'v', 60)
    clearMemoryCache()
    expect(await cacheGet('k')).toBe('v')
  })

  it('overwrites an existing key and returns the latest value', async () => {
    await cacheSet('k', 'old', 60)
    await cacheSet('k', 'new', 60)
    expect(await cacheGet('k')).toBe('new')
  })

  it('rejects a non-positive TTL', async () => {
    await expect(cacheSet('k', 'v', 0)).rejects.toThrow()
    await expect(cacheSet('k', 'v', -1)).rejects.toThrow()
  })
})

describe('expiry', () => {
  it('treats an expired memory entry as a miss', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await cacheSet('k', 'v', 1)
      await db.update(cacheEntries).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(cacheEntries.key, 'k'))
      vi.advanceTimersByTime(2000)
      expect(await cacheGet('k')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores an expired Postgres row after clearing memory', async () => {
    await cacheSet('k', 'v', 60)
    await db
      .update(cacheEntries)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(cacheEntries.key, 'k'))
    clearMemoryCache()
    expect(await cacheGet('k')).toBeNull()
  })
})

describe('cacheDelete', () => {
  it('removes a key from both memory and Postgres', async () => {
    await cacheSet('k', 'v', 60)
    expect(await cacheGet('k')).toBe('v')

    await cacheDelete('k')
    expect(await cacheGet('k')).toBeNull()

    clearMemoryCache()
    expect(await cacheGet('k')).toBeNull()
  })

  it('does not throw when deleting a missing key', async () => {
    await expect(cacheDelete('never-set')).resolves.toBeUndefined()
  })
})

describe('cacheGetOrLoad', () => {
  it('loads once for concurrent misses and shares the value', async () => {
    const load = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return { value: 'x', ttlSeconds: 60 }
    })

    const results = await Promise.all([
      cacheGetOrLoad('s', load),
      cacheGetOrLoad('s', load),
      cacheGetOrLoad('s', load),
      cacheGetOrLoad('s', load),
      cacheGetOrLoad('s', load),
    ])

    expect(results).toEqual(['x', 'x', 'x', 'x', 'x'])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('re-throws a rejecting load to every waiter, then retries on the next call', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ value: 'ok', ttlSeconds: 60 })

    const [first, second] = await Promise.allSettled([
      cacheGetOrLoad('f', load),
      cacheGetOrLoad('f', load),
    ])

    expect(first.status).toBe('rejected')
    expect(second.status).toBe('rejected')
    if (first.status === 'rejected') expect(first.reason.message).toMatch(/boom/)
    if (second.status === 'rejected') expect(second.reason.message).toMatch(/boom/)
    expect(load).toHaveBeenCalledTimes(1)

    const next = await cacheGetOrLoad('f', load)
    expect(next).toBe('ok')
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('returns a cached value without calling load', async () => {
    const load = vi.fn().mockResolvedValue({ value: 'loaded', ttlSeconds: 60 })
    await cacheSet('cached', 'value', 60)
    expect(await cacheGetOrLoad('cached', load)).toBe('value')
    expect(load).not.toHaveBeenCalled()
  })
})

describe('memory bound', () => {
  it('evicts the oldest memory entry but keeps it readable in Postgres', async () => {
    // Insert MEMORY_MAX_ENTRIES + 1 keys so the oldest entry is evicted from memory.
    for (let i = 0; i <= MEMORY_MAX_ENTRIES; i++) {
      await cacheSet(`key-${i}`, `v-${i}`, 60)
    }

    const value = await cacheGet('key-0')
    expect(value).toBe('v-0')
  }, 60000)
})

describe('purgeExpiredStore', () => {
  it('deletes only expired rows from both tables and returns the counts', async () => {
    const now = Date.now()
    const past = new Date(now - 1000)
    const future = new Date(now + 60000)

    await db.insert(cacheEntries).values([
      { key: 'old', value: 'a', expiresAt: past },
      { key: 'new', value: 'b', expiresAt: future },
    ])

    await db.insert(rateLimits).values([
      { key: 'old', count: 1, resetAt: past },
      { key: 'new', count: 1, resetAt: future },
    ])

    const result = await purgeExpiredStore()
    expect(result).toEqual({ cacheEntries: 1, rateLimits: 1 })

    const remainingCache = await db.select().from(cacheEntries)
    expect(remainingCache).toHaveLength(1)
    expect(remainingCache[0]?.key).toBe('new')

    const remainingRates = await db.select().from(rateLimits)
    expect(remainingRates).toHaveLength(1)
    expect(remainingRates[0]?.key).toBe('new')
  })
})
