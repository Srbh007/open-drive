// Purpose: where the user is — explorer location plus the human crumbs for the address bar (This PC › Drive › folders).
import * as React from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { notifyManager, useQueryClient } from "@tanstack/react-query"
import { customFolderKeys } from "@/components/custom-folders/keys"
import { MSG } from "@/lib/messages"
import type { CustomFolderDetail } from "@/lib/types"
import { locationHref, parseLocation, type ExplorerLocation } from "./location"
import { useDrives, useFolderChain } from "./use-explorer-data"

export type PlaceCrumb = { key: string; label: string; href: string; driveId?: string; folderId?: string | null; isThisPc?: boolean }

const PAGE_TITLES: Record<string, string> = {
  "": MSG.home,
  dashboard: "Dashboard",
  gallery: MSG.gallery,
  upload: "Upload",
  links: "Links",
  favorites: "Favorites",
  team: "Team",
  settings: "Settings",
  custom: MSG.customFolders,
  "api-keys": "API keys",
  webhooks: "Webhooks",
  appearance: "Appearance",
}

export type Place = {
  location: ExplorerLocation
  isExplorer: boolean
  crumbs: PlaceCrumb[]
  /** Parent location for Up (Alt+↑), null at the top. */
  upHref: string | null
  name: string
  url: string
}

/**
 * /custom/<id>: the custom folder's path from the cached details (the page loads them), never fetched or created here.
 * Without them only "Custom folders" shows — never the id — so server and first client render match.
 */
function useCustomCrumbs(pathname: string): PlaceCrumb[] | null {
  const parts = pathname.split("/").filter(Boolean)
  const id = parts[0] === "custom" && parts[1] ? parts[1] : ""
  // Reads the cache without creating a query: an empty query made here (the address bar renders before the page)
  // would make the page's HydrationBoundary defer its prefetched details to an effect, so the header would appear
  // only after hydration (layout shift).
  const qc = useQueryClient()
  const read = React.useCallback(() => (id ? qc.getQueryData<CustomFolderDetail>(customFolderKeys.detail(id)) : undefined), [qc, id])
  const subscribe = React.useCallback((onChange: () => void) => qc.getQueryCache().subscribe(notifyManager.batchCalls(onChange)) /* batched: hydration-time events never re-render mid-render */, [qc])
  const data = React.useSyncExternalStore(subscribe, read, read)
  return React.useMemo(() => {
    if (!id) return null
    const crumbs: PlaceCrumb[] = [{ key: "custom", label: MSG.customFolders, href: "/custom" }]
    for (const c of data?.crumbs ?? []) crumbs.push({ key: c.id, label: c.name, href: `/custom/${c.id}` })
    return crumbs
  }, [id, data])
}

export function usePlace(): Place {
  const pathname = usePathname()
  const params = useSearchParams()
  const search = params.toString()
  const location = React.useMemo(() => parseLocation(pathname, search), [pathname, search])
  const isExplorer = pathname.startsWith("/drive")
  const { data: drives = [] } = useDrives()
  const { data: path } = useFolderChain(location.folderId)
  const chain = React.useMemo(() => path?.crumbs ?? [], [path])
  const customCrumbs = useCustomCrumbs(pathname)

  return React.useMemo(() => {
    const url = search ? `${pathname}?${search}` : pathname
    if (customCrumbs) {
      const upHref = customCrumbs.length > 1 ? customCrumbs[customCrumbs.length - 2].href : null
      return { location, isExplorer, crumbs: customCrumbs, upHref, name: customCrumbs.at(-1)?.label ?? MSG.customFolders, url }
    }
    if (!isExplorer) {
      const parts = pathname.split("/").filter(Boolean)
      const crumbs = (parts.length ? parts : [""]).map((p, i) => ({ key: p || "home", label: PAGE_TITLES[p] ?? p, href: "/" + parts.slice(0, i + 1).join("/") }))
      const upHref = parts.length > 1 ? "/" + parts.slice(0, -1).join("/") : null
      return { location, isExplorer, crumbs, upHref, name: crumbs.at(-1)?.label ?? MSG.home, url }
    }
    const crumbs: PlaceCrumb[] = [{ key: "pc", label: MSG.thisPc, href: "/drive", isThisPc: true }]
    const drive = drives.find((d) => d.id === location.driveId)
    if (location.driveId) crumbs.push({ key: location.driveId, label: drive?.label ?? "…", href: locationHref({ driveId: location.driveId }), driveId: location.driveId, folderId: null })
    for (const c of location.folderId ? chain : []) {
      crumbs.push({ key: c.id, label: c.name, href: locationHref({ driveId: location.driveId, folderId: c.id }), driveId: location.driveId ?? undefined, folderId: c.id })
    }
    const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : null
    const upHref = location.query ? locationHref({ driveId: location.driveId, folderId: location.folderId }) : parent?.href ?? null
    return { location, isExplorer, crumbs, upHref, name: crumbs.at(-1)?.label ?? MSG.thisPc, url }
  }, [chain, customCrumbs, drives, isExplorer, location, pathname, search])
}
