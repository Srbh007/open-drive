// Purpose: per-request memo (AsyncLocalStorage) so one API request loads the same data once (prd F27).
// Outside a request (tests, scripts, cron helpers called directly) nothing is cached, so results are never stale.
import 'server-only'
import { AsyncLocalStorage } from 'node:async_hooks'

const storage = new AsyncLocalStorage<Map<string, Promise<unknown>>>()

/** Runs `fn` with a fresh request cache; defineRoute wraps every API request in this. */
export function withRequestCache<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run(new Map(), fn)
}

export function requestMemo<T>(key: string, load: () => Promise<T>): Promise<T> {
  const cache = storage.getStore()
  if (!cache) return load()
  const hit = cache.get(key)
  if (hit) return hit as Promise<T> // same key always stores the same type within one request
  const pending = load()
  cache.set(key, pending)
  return pending
}
