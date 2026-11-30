// @vitest-environment node
// Purpose: OD-138 automatic sync — requestSync rules, runSync continuation/push, routes, daily catch-up.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { MSG } from '@/lib/messages'
import { auditLog, driveAccounts, driveWatchChannels, syncState } from '@/server/db/schema'

let db: TestDb
let userId = ''
const afterTasks: (() => unknown)[] = []
const perform = vi.fn()
const ensureChannel = vi.fn()
const deliverDue = vi.fn(async () => ({ delivered: 0, retried: 0, failed: 0 }))
const fetchMock = vi.fn()
const SECRET = 'cron-secret-123456'

vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => afterTasks.push(fn) }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => ({ user: { id: userId, sv: 0 } })) }))
vi.mock('@/server/sync', () => ({ performIncrementalSync: (...a: unknown[]) => perform(...a) }))
vi.mock('@/server/services/push', () => ({ ensureWatchChannel: (...a: unknown[]) => ensureChannel(...a) }))
vi.mock('@/server/services/webhooks', () => ({ deliverDue: () => deliverDue() }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')
vi.stubEnv('CRON_SECRET', SECRET)

const sc = await import('./sync-control')
const { purgeExpired } = await import('./cron')
const { cacheSet, cacheGet } = await import('@/server/ttl-cache')
const { clearLimiterMemory } = await import('@/server/ratelimit')
const { clearUserCache } = await import('@/server/user-cache')
const drivesSyncRoute = await import('@/app/api/v1/drives/sync/route')
const drivesRoute = await import('@/app/api/v1/drives/route')
const cronSyncRoute = await import('@/app/api/v1/cron/sync/route')

let s: Seed
const ctx = { params: Promise.resolve({}) }
const runAfter = async () => {
  const tasks = afterTasks.splice(0)
  await Promise.all(tasks.map((t) => t()))
}
const OLD = new Date(Date.now() - 10 * 60_000)

beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  userId = s.owner.id
  clearUserCache()
  afterTasks.length = 0
  clearLimiterMemory()
  perform.mockReset().mockResolvedValue(true) // true = this run held the lease
  ensureChannel.mockReset().mockResolvedValue('renewed')
  fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  await db.update(driveAccounts).set({ lastSyncedAt: OLD })
  await db.insert(syncState).values([
    { driveAccountId: s.driveA.id, status: 'ok', pageToken: 'pt' },
    { driveAccountId: s.driveB.id, status: 'ok', pageToken: 'pt' },
  ])
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('requestSync', () => {
  it('starts stale active Drives and schedules runSync for each', async () => {
    const res = await sc.requestSync([s.driveA.id, s.driveB.id])
    expect(res.started.sort()).toEqual([s.driveA.id, s.driveB.id].sort())
    expect(res.skipped).toEqual([])
    expect(afterTasks).toHaveLength(1) // one after() runs the started Drives one after another
    await runAfter()
    expect(perform).toHaveBeenCalledTimes(2)
  })

  it('skips inactive, leased and recently synced Drives', async () => {
    await db.update(driveAccounts).set({ status: 'needs_reconnect' }).where(eq(driveAccounts.id, s.driveA.id))
    await db.update(syncState).set({ lockedUntil: new Date(Date.now() + 60_000) }).where(eq(syncState.driveAccountId, s.driveB.id))
    const res = await sc.requestSync([s.driveA.id, s.driveB.id])
    expect(res.started).toEqual([])
    expect(res.skipped.sort()).toEqual([s.driveA.id, s.driveB.id].sort())
    await db.update(syncState).set({ lockedUntil: null }).where(eq(syncState.driveAccountId, s.driveB.id))
    await db.update(driveAccounts).set({ lastSyncedAt: new Date() }).where(eq(driveAccounts.id, s.driveB.id))
    expect((await sc.requestSync([s.driveB.id])).started).toEqual([])
    expect(afterTasks).toHaveLength(0)
  })

  it('force starts a recently synced Drive but never a leased one', async () => {
    await db.update(driveAccounts).set({ lastSyncedAt: new Date() })
    expect((await sc.requestSync([s.driveB.id], { force: true })).started).toEqual([s.driveB.id])
    await db.update(syncState).set({ lockedUntil: new Date(Date.now() + 60_000) }).where(eq(syncState.driveAccountId, s.driveA.id))
    expect((await sc.requestSync([s.driveA.id], { force: true })).started).toEqual([])
  })

  it('does not re-kick within the kick TTL; force waits for the 20 s minimum gap', async () => {
    expect((await sc.requestSync([s.driveA.id])).started).toEqual([s.driveA.id])
    expect((await sc.requestSync([s.driveA.id])).skipped).toEqual([s.driveA.id])
    expect((await sc.requestSync([s.driveA.id], { force: true })).skipped).toEqual([s.driveA.id]) // kicked just now
    await cacheSet(`sync-kick:${s.driveA.id}`, String(Date.now() - sc.FORCE_MIN_GAP_MS - 1000), 120)
    expect((await sc.requestSync([s.driveA.id])).skipped).toEqual([s.driveA.id]) // still inside the 2 min kick TTL
    expect((await sc.requestSync([s.driveA.id], { force: true })).started).toEqual([s.driveA.id])
  })

  it('skips a Drive in failure backoff unless forced', async () => {
    await cacheSet(`sync-fail:${s.driveA.id}`, '3', 600)
    expect((await sc.requestSync([s.driveA.id])).skipped).toEqual([s.driveA.id])
    expect((await sc.requestSync([s.driveA.id], { force: true })).started).toEqual([s.driveA.id])
  })

  it('runs the started Drives one after another in a single after()', async () => {
    const order: string[] = []
    perform.mockImplementation(async (id: string) => {
      order.push(`start:${id}`)
      await new Promise((r) => setTimeout(r, 5))
      order.push(`end:${id}`)
      return true
    })
    const res = await sc.requestSync([s.driveA.id, s.driveB.id])
    await runAfter()
    expect(res.started).toHaveLength(2)
    expect(order).toHaveLength(4)
    expect(order[0].replace('start:', '')).toBe(order[1].replace('end:', ''))
  })

  it('treats an initial scan as stale even if lastSyncedAt is fresh', async () => {
    await db.update(driveAccounts).set({ lastSyncedAt: new Date() }).where(eq(driveAccounts.id, s.driveA.id))
    await db.update(syncState).set({ status: 'initial' }).where(eq(syncState.driveAccountId, s.driveA.id))
    expect((await sc.requestSync([s.driveA.id])).started).toEqual([s.driveA.id])
  })

  it('handles an empty list', async () => {
    expect(await sc.requestSync([])).toEqual({ started: [], skipped: [] })
  })
})

describe('requestSyncForUser', () => {
  it('only touches Drives the user can see', async () => {
    const res = await sc.requestSyncForUser(s.viewer, {}, { force: true })
    expect(res.started).toEqual([s.driveA.id])
  })

  it('404 for a Drive the user cannot see', async () => {
    await expect(sc.requestSyncForUser(s.viewer, { driveId: s.driveB.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(afterTasks).toHaveLength(0)
  })
})

describe('runSync', () => {
  const spyLogs = () => [vi.spyOn(console, 'log'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map((x) => x.mockImplementation(() => {}))
  const logged = (spies: ReturnType<typeof spyLogs>) => JSON.stringify(spies.map((x) => x.mock.calls))
  const progress = () =>
    perform.mockImplementation(async () => {
      await db.update(syncState).set({ scanPageToken: 'page-' + Math.random() }).where(eq(syncState.driveAccountId, s.driveA.id))
      return true
    })
  const finish = () =>
    perform.mockImplementation(async () => {
      await db.update(syncState).set({ status: 'ok', scanPageToken: null, pageToken: 'pt' }).where(eq(syncState.driveAccountId, s.driveA.id))
      return true
    })

  beforeEach(async () => {
    await db.update(syncState).set({ status: 'initial', pageToken: null }).where(eq(syncState.driveAccountId, s.driveA.id))
  })

  it('continues an unfinished scan with one authorised request and never logs the secret', async () => {
    const spies = spyLogs()
    progress()
    await sc.runSync(s.driveA.id)
    expect(perform).toHaveBeenCalledWith(s.driveA.id, sc.RUN_BUDGET_MS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toBe(`https://drive.example.com/api/v1/cron/sync?drive=${s.driveA.id}`)
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${SECRET}`)
    expect(init.redirect).toBe('error') // the secret is never forwarded to another host
    expect(logged(spies)).not.toContain(SECRET)
  })

  it('logs only the status when the continuation is refused or times out', async () => {
    const spies = spyLogs()
    progress()
    fetchMock.mockResolvedValueOnce(new Response('no', { status: 401 }))
    await sc.runSync(s.driveA.id)
    fetchMock.mockRejectedValueOnce(new Error('timeout'))
    await expect(sc.runSync(s.driveA.id)).resolves.toBeUndefined()
    expect(logged(spies)).not.toContain(SECRET)
  })

  it('does nothing more when another run holds the lease (perform returns false)', async () => {
    progress()
    perform.mockResolvedValue(false)
    await cacheSet(`sync-fails:${s.driveA.id}`, '2', 600)
    await sc.runSync(s.driveA.id)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ensureChannel).not.toHaveBeenCalled()
    expect(await cacheGet(`sync-fails:${s.driveA.id}`)).toBe('2') // a skipped run neither clears nor adds failures
  })

  it('refuses to send the secret to a non-https app URL outside development', async () => {
    const spies = spyLogs()
    const { env } = await import('@/env')
    const prev = env.NEXT_PUBLIC_APP_URL
    ;(env as { NEXT_PUBLIC_APP_URL: string }).NEXT_PUBLIC_APP_URL = 'http://drive.example.com'
    try {
      progress()
      await sc.runSync(s.driveA.id)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(logged(spies)).not.toContain(SECRET)
    } finally {
      ;(env as { NEXT_PUBLIC_APP_URL: string }).NEXT_PUBLIC_APP_URL = prev
    }
  })

  it('does not continue when the run made no progress', async () => {
    await sc.runSync(s.driveA.id)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ensureChannel).not.toHaveBeenCalled()
  })

  it('stops after MAX_CHAIN_RUNS continuations', async () => {
    progress()
    await cacheSet(`sync-chain:${s.driveA.id}`, String(sc.MAX_CHAIN_RUNS), 600)
    await sc.runSync(s.driveA.id)
    expect(fetchMock).not.toHaveBeenCalled()
    await cacheSet(`sync-chain:${s.driveA.id}`, String(sc.MAX_CHAIN_RUNS - 1), 600)
    await sc.runSync(s.driveA.id)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('opens the push channel when the scan finished and none exists', async () => {
    finish()
    await sc.runSync(s.driveA.id)
    expect(ensureChannel).toHaveBeenCalledWith(s.driveA.id)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('leaves an existing push channel alone', async () => {
    await db.insert(driveWatchChannels).values({ driveAccountId: s.driveA.id, channelId: 'c', resourceId: 'r', tokenHash: 'h', expiresAt: new Date(Date.now() + 86_400_000) })
    finish()
    await sc.runSync(s.driveA.id)
    expect(ensureChannel).not.toHaveBeenCalled()
  })

  describe('failure backoff', () => {
    const fails = () => cacheGet(`sync-fails:${s.driveA.id}`)
    const backoff = () => cacheGet(`sync-fail:${s.driveA.id}`)

    it('counts failures, backs off from the third, and a success clears both keys', async () => {
      spyLogs()
      perform.mockRejectedValue(new Error('google down'))
      await sc.runSync(s.driveA.id)
      await sc.runSync(s.driveA.id)
      expect(await fails()).toBe('2')
      expect(await backoff()).toBeNull()
      await sc.runSync(s.driveA.id)
      expect(await fails()).toBe(String(sc.FAIL_BACKOFF_AFTER))
      expect(await backoff()).toBe(String(sc.FAIL_BACKOFF_AFTER))
      expect((await sc.requestSync([s.driveA.id])).skipped).toEqual([s.driveA.id]) // stale, but backing off
      perform.mockResolvedValue(true)
      await sc.runSync(s.driveA.id)
      expect(await fails()).toBeNull()
      expect(await backoff()).toBeNull()
    })
  })

  it('never throws: sync, push and unknown Drive failures are logged', async () => {
    spyLogs()
    perform.mockRejectedValueOnce(new Error('google down'))
    await expect(sc.runSync(s.driveA.id)).resolves.toBeUndefined()
    finish()
    ensureChannel.mockRejectedValueOnce(new Error('watch failed'))
    await expect(sc.runSync(s.driveA.id)).resolves.toBeUndefined()
    await expect(sc.runSync('00000000-0000-4000-8000-000000000000')).resolves.toBeUndefined()
  })
})

describe('routes', () => {
  const post = (body: unknown) =>
    drivesSyncRoute.POST(new Request('https://drive.example.com/api/v1/drives/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), ctx)

  it('POST /drives/sync returns started/skipped and writes the drive.sync audit row', async () => {
    const res = await post({})
    expect(res.status).toBe(200)
    const { data } = await res.json()
    expect(data.started.sort()).toEqual([s.driveA.id, s.driveB.id].sort())
    expect(data.skipped).toEqual([])
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, 'drive.sync'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ target: '2', userId: s.owner.id })
  })

  it('POST /drives/sync is limited to 3 a minute: 429, Retry-After and the throttled message', async () => {
    for (let i = 0; i < 3; i++) expect((await post({})).status).toBe(200)
    const res = await post({})
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('60')
    expect((await res.json()).error.message).toBe(MSG.syncThrottled)
  })

  it('POST /drives/sync writes no audit row when nothing started', async () => {
    await post({}) // starts both; a second press is inside the 20 s gap
    const res = await post({})
    expect((await res.json()).data.started).toEqual([])
    expect(await db.select().from(auditLog).where(eq(auditLog.action, 'drive.sync'))).toHaveLength(1)
  })

  it('POST /drives/sync 404 for an invisible Drive and 400 for a bad id', async () => {
    userId = s.viewer.id
    clearUserCache()
    expect((await post({ driveId: s.driveB.id })).status).toBe(404)
    expect((await post({ driveId: 'nope' })).status).toBe(400)
  })

  it('GET /cron/sync?drive= needs the cron secret and schedules runSync', async () => {
    const url = `https://drive.example.com/api/v1/cron/sync?drive=${s.driveA.id}`
    expect((await cronSyncRoute.GET(new Request(url), ctx)).status).toBe(401)
    expect((await cronSyncRoute.GET(new Request(url, { headers: { authorization: 'Bearer wrong' } }), ctx)).status).toBe(401)
    expect(afterTasks).toHaveLength(0)
    const res = await cronSyncRoute.GET(new Request(url, { headers: { authorization: `Bearer ${SECRET}` } }), ctx)
    expect(res.status).toBe(200)
    expect(afterTasks).toHaveLength(1)
    await runAfter()
    expect(perform).toHaveBeenCalledWith(s.driveA.id, sc.RUN_BUDGET_MS)
  })

  it('GET /cron/sync without ?drive= still syncs every Drive', async () => {
    const res = await cronSyncRoute.GET(new Request('https://drive.example.com/api/v1/cron/sync', { headers: { authorization: `Bearer ${SECRET}` } }), ctx)
    expect((await res.json()).data).toMatchObject({ processed: 2, failed: 0 })
  })

  it('GET /drives returns isSyncing and a syncError flag only, and kicks stale Drives', async () => {
    await db.update(syncState).set({ error: 'google said: SECRET-DETAIL', lockedUntil: new Date(Date.now() + 60_000) }).where(eq(syncState.driveAccountId, s.driveA.id))
    const res = await drivesRoute.GET(new Request('https://drive.example.com/api/v1/drives'), ctx)
    const text = await res.text()
    expect(text).not.toContain('SECRET-DETAIL')
    const data = JSON.parse(text).data as { id: string; isSyncing: boolean; syncError: boolean }[]
    expect(data.find((d) => d.id === s.driveA.id)).toMatchObject({ isSyncing: true, syncError: true })
    const withTime = JSON.parse(text).data as { id: string; syncUpdatedAt: string | null }[]
    expect(typeof withTime.find((d) => d.id === s.driveA.id)?.syncUpdatedAt).toBe('string')
    expect(data.find((d) => d.id === s.driveB.id)).toMatchObject({ isSyncing: false, syncError: false })
    await runAfter() // the kick
    await runAfter() // the runSync it scheduled
    expect(perform).toHaveBeenCalledTimes(1) // A is leased, B is stale
    expect(perform).toHaveBeenCalledWith(s.driveB.id, sc.RUN_BUDGET_MS)
  })

  it('a first scan (status initial) counts as syncing', async () => {
    await db.update(syncState).set({ status: 'initial' }).where(eq(syncState.driveAccountId, s.driveB.id))
    const res = await drivesRoute.GET(new Request('https://drive.example.com/api/v1/drives'), ctx)
    const data = (await res.json()).data as { id: string; isSyncing: boolean }[]
    expect(data.find((d) => d.id === s.driveB.id)?.isSyncing).toBe(true)
  })

  it('a failing first scan shows as an error, not as endless scanning', async () => {
    await db.update(syncState).set({ status: 'initial', error: 'boom' }).where(eq(syncState.driveAccountId, s.driveB.id))
    const res = await drivesRoute.GET(new Request('https://drive.example.com/api/v1/drives'), ctx)
    const data = (await res.json()).data as { id: string; isSyncing: boolean; syncError: boolean }[]
    expect(data.find((d) => d.id === s.driveB.id)).toMatchObject({ isSyncing: false, syncError: true })
  })

  it('syncUpdatedAt is null for a Drive without sync state', async () => {
    await db.delete(syncState).where(eq(syncState.driveAccountId, s.driveB.id))
    const res = await drivesRoute.GET(new Request('https://drive.example.com/api/v1/drives'), ctx)
    const data = (await res.json()).data as { id: string; syncUpdatedAt: string | null }[]
    expect(data.find((d) => d.id === s.driveB.id)?.syncUpdatedAt).toBeNull()
  })
})

describe('kickSync', () => {
  const kick = (ids: string[]) => sc.kickSync(() => ids)

  it('takes an id array, schedules requestSync in after() and then runs the stale Drives', async () => {
    await kick([s.driveA.id, s.driveB.id])
    expect(afterTasks).toHaveLength(1)
    await runAfter() // the kick
    await runAfter() // the runQueue it scheduled
    expect(perform).toHaveBeenCalledTimes(2)
  })

  it('drops Drives kicked recently before any other query', async () => {
    await cacheSet(`sync-kick:${s.driveA.id}`, String(Date.now()), 120)
    await kick([s.driveA.id])
    await runAfter()
    expect(afterTasks).toHaveLength(0)
    expect(perform).not.toHaveBeenCalled()
  })

  it('does not throw when the id lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await sc.kickSync(async () => {
      throw new Error('lookup failed')
    })
    await expect(runAfter()).resolves.toBeUndefined()
  })
})

describe('continueUnfinishedScans', () => {
  const urls = () => fetchMock.mock.calls.map(([u]) => String(u))

  it('continues Drives with an unfinished scan or an initial status, and returns how many', async () => {
    await db.update(syncState).set({ scanPageToken: 'tok' }).where(eq(syncState.driveAccountId, s.driveA.id))
    await db.update(syncState).set({ status: 'initial' }).where(eq(syncState.driveAccountId, s.driveB.id))
    expect(await sc.continueUnfinishedScans()).toBe(2)
    expect(urls().sort()).toEqual([
      `https://drive.example.com/api/v1/cron/sync?drive=${s.driveA.id}`,
      `https://drive.example.com/api/v1/cron/sync?drive=${s.driveB.id}`,
    ].sort())
  })

  it('skips finished, failing and inactive Drives', async () => {
    await db.update(syncState).set({ scanPageToken: 'tok', error: 'failing' }).where(eq(syncState.driveAccountId, s.driveA.id))
    await db.update(syncState).set({ status: 'initial' }).where(eq(syncState.driveAccountId, s.driveB.id))
    await db.update(driveAccounts).set({ status: 'needs_reconnect' }).where(eq(driveAccounts.id, s.driveB.id))
    expect(await sc.continueUnfinishedScans()).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the daily cleanup reports how many it continued', async () => {
    await db.update(syncState).set({ scanPageToken: 'tok' }).where(eq(syncState.driveAccountId, s.driveA.id))
    const res = await purgeExpired()
    expect(res.sync).toMatchObject({ processed: 2, failed: 0, continued: 1 })
    expect(urls()).toEqual([`https://drive.example.com/api/v1/cron/sync?drive=${s.driveA.id}`])
  })
})

describe('daily cleanup catch-up', () => {
  it('includes a sync result', async () => {
    const res = await purgeExpired()
    expect(res.sync).toMatchObject({ processed: 2, failed: 0 })
  })

  it('a failing sync does not break the purge', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    perform.mockRejectedValue(new Error('boom'))
    const res = await purgeExpired()
    expect(res.sync).toMatchObject({ processed: 0, failed: 2 })
    expect(res).toMatchObject({ requestLogs: 0, events: 0, deliveries: 0, uploads: 0 })
  })
})
