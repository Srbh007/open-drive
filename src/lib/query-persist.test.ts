// Purpose: prd F27 — saved folder lists come back after a reload, expire after a day, never cross to another person.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { clearPersistedQueryCache, PERSIST_KEY, persistQueryCache, restoreQueryCache } from './query-persist'

const A = { id: 'user-a' }
const B = { id: 'user-b' }
const ITEMS_KEY = ['items', 'drive-1', 'root', 'name', 'asc', false]

beforeEach(() => {
  localStorage.clear()
  vi.useRealTimers()
})

async function saved(qc: QueryClient, restored: string | null = null) {
  vi.useFakeTimers()
  const stop = persistQueryCache(qc, restored)
  qc.setQueryData(['me'], A)
  qc.setQueryData(ITEMS_KEY, { pages: [{ data: [{ id: 'f1', name: 'a.jpg' }] }], pageParams: [1] })
  qc.setQueryData(['search', 'x', 'all'], { pages: [] })
  vi.advanceTimersByTime(1500)
  stop()
  vi.useRealTimers()
}

describe('saved query cache', () => {
  it('restores folder lists after a reload, but not search results', async () => {
    await saved(new QueryClient())
    const next = new QueryClient()
    expect(restoreQueryCache(next)).toBe('user-a')
    expect(next.getQueryData(ITEMS_KEY)).toBeTruthy()
    expect(next.getQueryData(['search', 'x', 'all'])).toBeUndefined()
  })

  it('drops a copy older than 24 hours', async () => {
    await saved(new QueryClient())
    const next = new QueryClient()
    expect(restoreQueryCache(next, Date.now() + 25 * 60 * 60 * 1000)).toBeNull()
    expect(localStorage.getItem(PERSIST_KEY)).toBeNull()
  })

  it('throws away the previous person\'s folders when someone else signs in', async () => {
    await saved(new QueryClient())
    const qc = new QueryClient()
    const restored = restoreQueryCache(qc)
    const stop = persistQueryCache(qc, restored)
    await qc.fetchQuery({ queryKey: ['me'], queryFn: async () => B, staleTime: 0 })
    expect(qc.getQueryData(ITEMS_KEY)).toBeUndefined()
    expect(localStorage.getItem(PERSIST_KEY)).toBeNull()
    stop()
  })

  it('is wiped by sign-out', async () => {
    await saved(new QueryClient())
    clearPersistedQueryCache()
    expect(restoreQueryCache(new QueryClient())).toBeNull()
  })
})
