// @vitest-environment node
// Purpose: Tests for the fixed-window Postgres rate limiter.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { rateLimits } from '@/server/db/schema'

let db: TestDb

vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))

const { createLimiter, apiKeyLimiter, clearLimiterMemory } = await import('@/server/ratelimit')

beforeEach(async () => {
  db = await createTestDb()
  clearLimiterMemory()
})

describe('createLimiter', () => {
  it('allows max hits per window and then refuses from memory', async () => {
    const limiter = createLimiter('t', 3, 60)

    const first = await limiter.limit('a')
    const second = await limiter.limit('a')
    const third = await limiter.limit('a')

    expect([first.success, first.remaining]).toEqual([true, 2])
    expect([second.success, second.remaining]).toEqual([true, 1])
    expect([third.success, third.remaining]).toEqual([true, 0])

    const beforeFourth = Date.now()
    const fourth = await limiter.limit('a')
    expect(fourth.success).toBe(false)
    expect(fourth.remaining).toBe(0)
    expect(fourth.reset).toBeGreaterThan(beforeFourth)
    expect(fourth.reset).toBeLessThanOrEqual(beforeFourth + 61000)

    const fifth = await limiter.limit('a')
    expect(fifth.success).toBe(false)
    expect(fifth.reset).toBe(fourth.reset)

    const [row] = await db.select().from(rateLimits).where(eq(rateLimits.key, 't:a'))
    expect(Number(row?.count)).toBe(4)
  })

  it('starts a new window after resetAt passes', async () => {
    const limiter = createLimiter('t', 3, 60)
    await limiter.limit('a')
    await limiter.limit('a')
    await limiter.limit('a')
    await limiter.limit('a')

    await db
      .update(rateLimits)
      .set({ resetAt: new Date(Date.now() - 1000) })
      .where(eq(rateLimits.key, 't:a'))
    clearLimiterMemory()

    const next = await limiter.limit('a')
    expect(next.success).toBe(true)
    expect(next.remaining).toBe(2)

    const [row] = await db.select().from(rateLimits).where(eq(rateLimits.key, 't:a'))
    expect(Number(row?.count)).toBe(1)
  })

  it('tracks ids independently', async () => {
    const limiter = createLimiter('t', 3, 60)
    await limiter.limit('a')
    await limiter.limit('a')
    await limiter.limit('a')

    const denied = await limiter.limit('a')
    expect(denied.success).toBe(false)

    const firstB = await limiter.limit('b')
    expect(firstB.success).toBe(true)
    expect(firstB.remaining).toBe(2)

    const [rowA] = await db.select().from(rateLimits).where(eq(rateLimits.key, 't:a'))
    const [rowB] = await db.select().from(rateLimits).where(eq(rateLimits.key, 't:b'))
    expect(Number(rowA?.count)).toBe(4)
    expect(Number(rowB?.count)).toBe(1)
  })
})

describe('apiKeyLimiter', () => {
  it('memoises limiters by per-minute budget', () => {
    expect(apiKeyLimiter(120)).toBe(apiKeyLimiter(120))
  })
})
