// Purpose: small layout hooks — a CSS media query as a boolean and an element's live width (ResizeObserver).
import * as React from "react"

export function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query)
      mql.addEventListener("change", onChange)
      return () => mql.removeEventListener("change", onChange)
    },
    [query],
  )
  return React.useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}

export function useElementWidth<T extends HTMLElement>(): [React.RefCallback<T>, number] {
  const [width, setWidth] = React.useState(0)
  const observer = React.useRef<ResizeObserver | null>(null)
  const ref = React.useCallback((el: T | null) => {
    observer.current?.disconnect()
    if (!el) return
    setWidth(el.clientWidth)
    observer.current = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0))
    observer.current.observe(el)
  }, [])
  return [ref, width]
}

export const NARROW_QUERY = "(max-width: 768px)"
export const COARSE_QUERY = "(pointer: coarse)"

const noSubscribe = () => () => undefined

/**
 * False while React hydrates server HTML, true afterwards. Layout that depends on media queries (narrow, touch)
 * waits for it, so a placeholder is never drawn at the server's guess and then moved (no layout shift).
 */
export function useHydrated(): boolean {
  return React.useSyncExternalStore(noSubscribe, () => true, () => false)
}
