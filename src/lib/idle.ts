// Purpose: run background work when the browser is idle (Safari has no requestIdleCallback: short timeout instead).

type IdleWindow = {
  requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number
  cancelIdleCallback?: (handle: number) => void
}

/** Schedules `fn` for an idle moment (at the latest after `timeout` ms); returns a cancel function. */
export function whenIdle(fn: () => void, timeout = 2000): () => void {
  if (typeof window === "undefined") return () => undefined
  const w = window as unknown as IdleWindow
  if (w.requestIdleCallback && w.cancelIdleCallback) {
    const handle = w.requestIdleCallback(fn, { timeout })
    return () => w.cancelIdleCallback?.(handle)
  }
  const handle = window.setTimeout(fn, Math.min(timeout, 500))
  return () => window.clearTimeout(handle)
}
