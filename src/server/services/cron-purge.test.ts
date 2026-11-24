// @vitest-environment node
// Purpose: purgeExpired runs the webhook retry pass and survives it failing (OD-136 B10).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'

let db: TestDb
const deliverDue = vi.fn()
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('@/server/services/webhooks', () => ({ deliverDue: (...a: unknown[]) => deliverDue(...a) }))

const { purgeExpired } = await import('./cron')

beforeEach(async () => {
  db = await createTestDb()
  deliverDue.mockReset()
})

describe('purgeExpired', () => {
  it('returns webhook counts from deliverDue', async () => {
    deliverDue.mockResolvedValueOnce({ delivered: 2, retried: 1, failed: 0 }).mockResolvedValueOnce({ delivered: 0, retried: 0, failed: 0 })
    const res = await purgeExpired()
    expect(res.webhooks).toEqual({ delivered: 2, retried: 1, failed: 0, error: false })
    expect(deliverDue).toHaveBeenCalledTimes(2)
  })

  it('a throwing deliverDue does not stop the purge; error is recorded', async () => {
    deliverDue.mockRejectedValue(new Error('boom'))
    const res = await purgeExpired()
    expect(res.webhooks).toMatchObject({ error: true })
    expect(res).toMatchObject({ requestLogs: 0, events: 0, deliveries: 0, uploads: 0 })
    expect(typeof res.at).toBe('string')
  })
})
