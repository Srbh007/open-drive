"use client"
// Purpose: the Windows 11 Explorer frame around every portal page — address row on top, navigation pane on the left,
// page content on the right; also owns history tracking, saved view/sort and the navigation shortcuts.
import * as React from "react"
import { useRouter } from "next/navigation"
import { AddressBar } from "./AddressBar"
import { NavPane } from "./NavPane"
import { isTextField, shortcutFor } from "./keyboard"
import { SEARCH_INPUT_ID } from "./SearchBox"
import { useExplorerStore } from "./store"
import { usePlace, type Place } from "./use-place"
import { parseLocation } from "./location"
import { usePrefetchFolder } from "./use-explorer-data"
import { useQueryClient } from "@tanstack/react-query"
import { persistQueryCache, restoreQueryCache } from "@/lib/query-persist"

function useNavigationShortcuts(place: Place) {
  const router = useRouter()
  const placeRef = React.useRef(place)
  placeRef.current = place
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("[role=dialog]")) return
      const action = shortcutFor(e, isTextField(e.target))
      const store = useExplorerStore.getState()
      if (action === "back") router.back()
      else if (action === "forward") router.forward()
      else if (action === "up" && placeRef.current.upHref) router.push(placeRef.current.upHref)
      else if (action === "editAddress") store.setEditingAddress(true)
      else if (action === "search") document.getElementById(SEARCH_INPUT_ID)?.focus()
      else return
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [router])
}

/** Hovering or focusing any link to a Drive or folder (sidebar, breadcrumbs, This PC) loads its contents (prd F27). */
function useLinkPrefetch() {
  const prefetch = usePrefetchFolder()
  React.useEffect(() => {
    const onIntent = (e: Event) => {
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href^='/drive/']") : null
      if (!link) return
      const loc = parseLocation(link.pathname, link.search)
      if (loc.driveId && !loc.query) void prefetch(loc.driveId, loc.folderId, useExplorerStore.getState().sort).catch(() => undefined)
    }
    document.addEventListener("pointerover", onIntent, { passive: true })
    document.addEventListener("focusin", onIntent)
    return () => {
      document.removeEventListener("pointerover", onIntent)
      document.removeEventListener("focusin", onIntent)
    }
  }, [prefetch])
}

/**
 * Puts the saved folder lists back (prd F27). It runs here, inside the Suspense boundary the shell hydrates in,
 * once the whole shell has hydrated and before its first paint: earlier, the still-hydrating shell would render
 * restored data the server never sent (hydration mismatch). Restored data is shown at once and refreshed quietly.
 */
function useSavedQueryCache() {
  const qc = useQueryClient()
  React.useLayoutEffect(() => persistQueryCache(qc, restoreQueryCache(qc)), [qc])
}

export function ExplorerShell({ children }: { children: React.ReactNode }) {
  const place = usePlace()
  const trackLocation = useExplorerStore((s) => s.trackLocation)
  const loadPrefs = useExplorerStore((s) => s.loadPrefs)
  // Before the first paint and before any folder is fetched: the saved view/sort decide the layout and the query.
  React.useLayoutEffect(() => loadPrefs(), [loadPrefs])
  React.useEffect(() => trackLocation(place.url), [place.url, trackLocation])
  useNavigationShortcuts(place)
  useLinkPrefetch()
  useSavedQueryCache()

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <AddressBar place={place} />
      <div className="flex min-h-0 flex-1">
        <NavPane location={place.location} />
        <main id="main" className="od-scroll flex min-w-0 flex-1 flex-col overflow-y-auto bg-card">{children}</main>
      </div>
    </div>
  )
}

/** Server-rendered frame shown until the URL-dependent shell hydrates (keeps layout stable, no CLS). */
export function ShellSkeleton() {
  return (
    <div className="flex h-dvh flex-col bg-background" aria-busy="true">
      <div className="h-12 shrink-0 border-b border-border bg-muted" />
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[248px] shrink-0 border-r border-border bg-muted lg:block" />
        <div className="flex-1 bg-card" />
      </div>
    </div>
  )
}
