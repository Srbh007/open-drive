"use client"
// Purpose: navigation pane — Home, Gallery, pinned places, This PC (Drives as disks with storage and folder tree),
// Team/Settings for admins. ≤ 1024 px it becomes a slide-over drawer (design.md §4).
import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { signOut } from "next-auth/react"
import { Home, Images, LayoutDashboard, Link2, LogOut, Monitor, Pin, Settings, Star, UploadCloud, Users, X } from "lucide-react"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import { clearPwaCache } from "@/components/pwa/clear-cache"
import { DiskItem } from "./NavTree"
import { useExplorerStore } from "./store"
import { isAdminRole, useDrives, useMe } from "./use-explorer-data"
import type { ExplorerLocation } from "./location"

type NavLink = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; pinned?: boolean; admin?: boolean }

const TOP: NavLink[] = [
  { href: "/", label: MSG.home, icon: Home },
  { href: "/gallery", label: MSG.gallery, icon: Images },
]
const PINNED: NavLink[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, pinned: true },
  { href: "/upload", label: "Upload", icon: UploadCloud, pinned: true },
  { href: "/links", label: "Links", icon: Link2, pinned: true },
  { href: "/favorites", label: "Favorites", icon: Star, pinned: true },
]
const ADMIN: NavLink[] = [
  { href: "/team", label: "Team", icon: Users, admin: true },
  { href: "/settings", label: "Settings", icon: Settings, admin: true },
]

function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)
}

function LinkRow({ link, pathname }: { link: NavLink; pathname: string }) {
  const Icon = link.icon
  const active = isActive(pathname, link.href)
  return (
    <li>
      <Link href={link.href} aria-current={active ? "page" : undefined} className={cn("od-focus od-touch flex h-8 items-center gap-2 rounded-sm px-2 text-sm text-foreground hover:bg-accent", active && "bg-selected")}>
        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate">{link.label}</span>
        {link.pinned && <Pin className="h-3 w-3 shrink-0 rotate-45 text-muted-foreground" aria-label="Pinned" />}
      </Link>
    </li>
  )
}

function ThisPc({ location, pathname }: { location: ExplorerLocation; pathname: string }) {
  const drives = useDrives()
  return (
    <ul role="tree" aria-label={MSG.thisPc}>
      <li role="treeitem" aria-expanded="true" aria-selected={pathname === "/drive"}>
        <Link href="/drive" className={cn("od-focus od-touch flex h-8 items-center gap-2 rounded-sm px-2 text-sm hover:bg-accent", pathname === "/drive" && "bg-selected")}>
          <Monitor className="h-4 w-4 text-muted-foreground" aria-hidden />
          {MSG.thisPc}
        </Link>
        {drives.isLoading && <div className="mx-2 my-1 h-10 animate-pulse rounded-sm bg-muted" aria-hidden />}
        {drives.isError && (
          <button type="button" className="mx-2 text-xs text-danger underline" onClick={() => void drives.refetch()}>Couldn&apos;t load Drives. Retry</button>
        )}
        <ul role="group">
          {drives.data?.map((d) => (
            <DiskItem key={d.id} drive={d} active={location.driveId === d.id} activeFolderId={location.driveId === d.id ? location.folderId : null} />
          ))}
        </ul>
      </li>
    </ul>
  )
}

export function NavPane({ location }: { location: ExplorerLocation }) {
  const pathname = usePathname()
  const { data: me } = useMe()
  const navOpen = useExplorerStore((s) => s.navOpen)
  const setNavOpen = useExplorerStore((s) => s.setNavOpen)
  const admin = isAdminRole(me?.role)
  React.useEffect(() => setNavOpen(false), [pathname, setNavOpen])

  return (
    <>
      {navOpen && <div className="fixed inset-0 z-40 bg-scrim min-[1025px]:hidden" onClick={() => setNavOpen(false)} aria-hidden />}
      <aside
        aria-label="Navigation pane"
        className={cn(
          "od-scroll flex w-[248px] shrink-0 flex-col overflow-y-auto border-r border-border bg-muted p-2",
          "max-[1025px]:fixed max-[1025px]:inset-y-0 max-[1025px]:left-0 max-[1025px]:z-50 max-[1025px]:w-[280px] max-[1025px]:shadow-menu max-[1025px]:transition-transform",
          navOpen ? "max-[1025px]:translate-x-0" : "max-[1025px]:invisible max-[1025px]:-translate-x-full",
        )}
      >
        <div className="mb-1 flex items-center justify-between min-[1025px]:hidden">
          <span className="px-2 font-semibold">Open Drive</span>
          <button type="button" className="od-toolbar-btn od-focus" aria-label="Close navigation pane" onClick={() => setNavOpen(false)}><X className="h-4 w-4" aria-hidden /></button>
        </div>
        <ul>{TOP.map((l) => <LinkRow key={l.href} link={l} pathname={pathname} />)}</ul>
        <ul className="mt-1">{PINNED.map((l) => <LinkRow key={l.href} link={l} pathname={pathname} />)}</ul>
        <hr className="my-2 border-border" />
        <ThisPc location={location} pathname={pathname} />
        {admin && (
          <>
            <hr className="my-2 border-border" />
            <ul>{ADMIN.map((l) => <LinkRow key={l.href} link={l} pathname={pathname} />)}</ul>
          </>
        )}
        <div className="mt-auto pt-2">
          <button
            type="button"
            className="od-focus od-touch flex h-8 w-full items-center gap-2 rounded-sm px-2 text-sm text-muted-foreground hover:bg-accent"
            onClick={() => { clearPwaCache(); void signOut({ callbackUrl: "/login" }) }}
          >
            <LogOut className="h-4 w-4" aria-hidden /> Sign out
          </button>
        </div>
      </aside>
    </>
  )
}
