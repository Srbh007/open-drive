// Purpose: keep folder lists, Drives and the signed-in user in localStorage so reopening the app shows the last view
// at once and refreshes it quietly (prd F27). Only names and metadata are stored — never file contents.
// Cleared on sign-out, on the login page, and when a different person signs in on the same browser.
import { dehydrate, hydrate, type QueryClient } from "@tanstack/react-query"

export const PERSIST_KEY = "od-query-cache-v1"
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_CHARS = 2_000_000 // stays well under the ~5 MB localStorage limit
const SAVE_DELAY_MS = 1000
const PERSISTED_ROOTS: ReadonlySet<string> = new Set(["me", "drives", "items", "chain", "dashboard"])

type Saved = { savedAt: number; userId: string | null; state: ReturnType<typeof dehydrate> }

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage
  } catch {
    return null // blocked storage (private mode, policy)
  }
}

function userIdOf(qc: QueryClient): string | null {
  const me = qc.getQueryData<{ id?: string }>(["me"])
  return typeof me?.id === "string" ? me.id : null
}

export function clearPersistedQueryCache(): void {
  try {
    storage()?.removeItem(PERSIST_KEY)
  } catch {
    // nothing to clear
  }
}

/** Puts the saved cache back (older than 24 h is dropped). Returns the user id it belonged to. */
export function restoreQueryCache(qc: QueryClient, now = Date.now()): string | null {
  try {
    const raw = storage()?.getItem(PERSIST_KEY)
    if (!raw) return null
    const saved = JSON.parse(raw) as Saved
    if (typeof saved.savedAt !== "number" || now - saved.savedAt > MAX_AGE_MS) {
      clearPersistedQueryCache()
      return null
    }
    // The server already put the signed-in user in the cache: a copy saved by someone else is dropped before it is shown.
    const current = userIdOf(qc)
    if (current && current !== saved.userId) {
      clearPersistedQueryCache()
      return null
    }
    hydrate(qc, saved.state)
    return saved.userId
  } catch {
    clearPersistedQueryCache()
    return null
  }
}

/** Saves the cache (debounced) whenever it changes; returns the unsubscribe function. */
export function persistQueryCache(qc: QueryClient, restoredUserId: string | null): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    timer = undefined
    const userId = userIdOf(qc)
    if (!userId) return
    const state = dehydrate(qc, {
      shouldDehydrateQuery: (q) => q.state.status === "success" && PERSISTED_ROOTS.has(String(q.queryKey[0])),
    })
    const raw = JSON.stringify({ savedAt: Date.now(), userId, state } satisfies Saved)
    // A folder still being created (temporary id) is never saved; the next save after it settles will be.
    if (raw.includes('"temp-')) return
    try {
      if (raw.length <= MAX_CHARS) storage()?.setItem(PERSIST_KEY, raw)
      else clearPersistedQueryCache()
    } catch {
      clearPersistedQueryCache() // quota exceeded: better nothing than a stale partial copy
    }
  }
  let checkedUser = restoredUserId === null
  const unsubscribe = qc.getQueryCache().subscribe((event) => {
    // A different person on this browser: drop everything restored from the previous person.
    // Only a fresh answer from the server counts (not the restored copy, not a fetch merely starting).
    if (!checkedUser && event.query.queryKey[0] === "me" && event.type === "updated" && event.action.type === "success" && !event.action.manual) {
      const current = userIdOf(qc)
      if (current && current !== restoredUserId) {
        for (const root of PERSISTED_ROOTS) if (root !== "me") qc.removeQueries({ queryKey: [root] })
        clearPersistedQueryCache()
      }
      if (current) checkedUser = true
    }
    if (timer === undefined) timer = setTimeout(save, SAVE_DELAY_MS)
  })
  return () => {
    if (timer !== undefined) clearTimeout(timer)
    unsubscribe()
  }
}
