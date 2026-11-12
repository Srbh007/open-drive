// Purpose: where the user is — explorer location plus the human crumbs for the address bar (This PC › Drive › folders).
import * as React from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { MSG } from "@/lib/messages"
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

export function usePlace(): Place {
  const pathname = usePathname()
  const params = useSearchParams()
  const search = params.toString()
  const location = React.useMemo(() => parseLocation(pathname, search), [pathname, search])
  const isExplorer = pathname.startsWith("/drive")
  const { data: drives = [] } = useDrives()
  const { data: path } = useFolderChain(location.folderId)
  const chain = React.useMemo(() => path?.crumbs ?? [], [path])

  return React.useMemo(() => {
    const url = search ? `${pathname}?${search}` : pathname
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
  }, [chain, drives, isExplorer, location, pathname, search])
}
