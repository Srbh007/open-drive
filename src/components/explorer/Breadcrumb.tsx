"use client"
// Purpose: breadcrumb crumbs with › chevrons; each chevron lists the folders inside that crumb (siblings of the next one).
import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, Monitor } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { FolderIcon, DiskIcon } from "./icons/FileTypeIcon"
import { locationHref } from "./location"
import { useDrives, useFolderItems } from "./use-explorer-data"
import type { Place, PlaceCrumb } from "./use-place"

const BY_NAME = { key: "name", dir: "asc" } as const

function CrumbMenuItems({ crumb }: { crumb: PlaceCrumb }) {
  const router = useRouter()
  const { data: drives = [] } = useDrives()
  const folders = useFolderItems(crumb.driveId ?? null, crumb.folderId ?? null, BY_NAME, { foldersOnly: true, enabled: !crumb.isThisPc })
  if (crumb.isThisPc) {
    return drives.map((d) => (
      <DropdownMenuItem key={d.id} onClick={() => router.push(locationHref({ driveId: d.id }))}>
        <DiskIcon size={16} /> {d.label}
      </DropdownMenuItem>
    ))
  }
  const list = folders.data?.pages.flatMap((p) => p.data) ?? []
  if (folders.isLoading) return <div className="px-2 py-1 text-xs text-muted-foreground">Loading…</div>
  if (list.length === 0) return <div className="px-2 py-1 text-xs text-muted-foreground">No folders</div>
  return list.map((f) => (
    <DropdownMenuItem key={f.id} onClick={() => router.push(locationHref({ driveId: f.driveAccountId, folderId: f.id }))}>
      <FolderIcon size={16} /> <span className="truncate">{f.name}</span>
    </DropdownMenuItem>
  ))
}

function CrumbChevron({ crumb }: { crumb: PlaceCrumb }) {
  const [open, setOpen] = React.useState(false)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {/* 24x28 box (Lighthouse target-size); on touch an invisible 44x44 hit area around it, so the look stays compact. */}
      <DropdownMenuTrigger className="od-focus relative flex h-7 w-6 shrink-0 items-center justify-center rounded-sm hover:bg-accent pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:size-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2 pointer-coarse:after:content-['']" aria-label={`Folders in ${crumb.label}`}>
        <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-90")} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-80 w-64 shadow-menu">{open && <CrumbMenuItems crumb={crumb} />}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export function Breadcrumb({ place, onEdit }: { place: Place; onEdit: () => void }) {
  const last = place.crumbs.length - 1
  return (
    <nav aria-label="Address" className="flex h-full min-w-0 flex-1 cursor-text items-center overflow-hidden px-1" onClick={(e) => e.target === e.currentTarget && onEdit()}>
      {place.isExplorer && <Monitor className="mx-1 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
      <ol className="flex min-w-0 items-center">
        {place.crumbs.map((crumb, i) => (
          <li key={crumb.key} className={cn("flex min-w-0 items-center", i < last && "hidden md:flex")}>
            <Link
              href={crumb.href}
              aria-current={i === last ? "page" : undefined}
              className="od-focus truncate rounded-sm px-1.5 py-0.5 text-sm text-foreground hover:bg-accent"
            >
              {crumb.label}
            </Link>
            {place.isExplorer && (i < last || crumb.driveId || crumb.isThisPc) && <CrumbChevron crumb={crumb} />}
          </li>
        ))}
      </ol>
      <span className="h-full min-w-6 flex-1" onClick={onEdit} aria-hidden />
    </nav>
  )
}
