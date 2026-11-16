"use client"
// Purpose: lazy folder tree under each Drive in the navigation pane (role=tree, aria-expanded; children load on expand).
import * as React from "react"
import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { driveColor } from "@/lib/drive-color"
import { formatBytes } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { DriveSummary } from "@/lib/types"
import { DiskIcon, FolderIcon } from "./icons/FileTypeIcon"
import { locationHref } from "./location"
import { useFolderItems } from "./use-explorer-data"
import { isTempId } from "./optimistic"

const BY_NAME = { key: "name", dir: "asc" } as const
const INDENT_PX = 14

type RowProps = { href: string; label: string; depth: number; expanded: boolean; onToggle: () => void; active: boolean; icon: React.ReactNode; children?: React.ReactNode }

function TreeRow({ href, label, depth, expanded, onToggle, active, icon, children }: RowProps) {
  return (
    <li role="treeitem" aria-expanded={expanded} aria-selected={active} aria-label={label}>
      <div className={cn("od-touch flex h-8 items-center gap-1 rounded-sm pr-2 text-sm hover:bg-accent", active && "bg-selected")} style={{ paddingLeft: depth * INDENT_PX }}>
        <button type="button" aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`} className="flex h-6 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent" onClick={onToggle}>
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-90")} aria-hidden />
        </button>
        <Link
          href={href}
          className="od-focus flex min-w-0 flex-1 items-center gap-2 rounded-sm py-1"
          onKeyDown={(e) => {
            // Tree keyboard model: Right expands, Left collapses (WAI-ARIA tree pattern).
            if ((e.key === "ArrowRight" && !expanded) || (e.key === "ArrowLeft" && expanded)) {
              e.preventDefault()
              onToggle()
            }
          }}
        >
          {icon}
          <span className="truncate">{label}</span>
        </Link>
      </div>
      {children}
    </li>
  )
}

function FolderChildren({ driveId, folderId, depth, activeFolderId }: { driveId: string; folderId: string | null; depth: number; activeFolderId: string | null }) {
  const q = useFolderItems(driveId, folderId, BY_NAME, { foldersOnly: true })
  // A new folder still being created has a temporary id the server does not know: keep it out of the tree.
  const folders = (q.data?.pages.flatMap((p) => p.data) ?? []).filter((f) => !isTempId(f.id))
  if (q.isLoading) return <div className="h-7 animate-pulse rounded-sm bg-muted" style={{ marginLeft: depth * INDENT_PX + 24 }} aria-hidden />
  if (q.isError) {
    return (
      <button type="button" className="text-xs text-danger underline" style={{ marginLeft: depth * INDENT_PX + 24 }} onClick={() => void q.refetch()}>
        Couldn&apos;t load folders. Retry
      </button>
    )
  }
  return (
    <ul role="group">
      {folders.map((f) => (
        <FolderNode key={f.id} driveId={driveId} id={f.id} name={f.name} depth={depth} activeFolderId={activeFolderId} />
      ))}
      {q.hasNextPage && (
        <li><button type="button" className="text-xs text-primary hover:underline" style={{ marginLeft: depth * INDENT_PX + 24 }} onClick={() => void q.fetchNextPage()}>Show more</button></li>
      )}
    </ul>
  )
}

function FolderNode({ driveId, id, name, depth, activeFolderId }: { driveId: string; id: string; name: string; depth: number; activeFolderId: string | null }) {
  const [expanded, setExpanded] = React.useState(false)
  return (
    <TreeRow href={locationHref({ driveId, folderId: id })} label={name} depth={depth} expanded={expanded} onToggle={() => setExpanded(!expanded)} active={activeFolderId === id} icon={<FolderIcon size={16} />}>
      {expanded && <FolderChildren driveId={driveId} folderId={id} depth={depth + 1} activeFolderId={activeFolderId} />}
    </TreeRow>
  )
}

/** Storage bar thresholds from design.md §3 DiskItem: warning ≥ 80 %, danger ≥ 95 %. */
export function storageLevel(used: number, total: number | null): { pct: number; tone: "normal" | "warning" | "danger" } {
  if (!total || total <= 0) return { pct: 0, tone: "normal" }
  const pct = Math.min(100, Math.max(0, (used / total) * 100))
  return { pct, tone: pct >= 95 ? "danger" : pct >= 80 ? "warning" : "normal" }
}

const TONE_CLASS = { normal: "bg-primary", warning: "bg-warning", danger: "bg-danger" } as const

export function DiskItem({ drive, active, activeFolderId }: { drive: DriveSummary; active: boolean; activeFolderId: string | null }) {
  // Collapsed until the user opens it: auto-expanding would add a 4th API call to first load (performance.md budget).
  const [expanded, setExpanded] = React.useState(false)
  const used = Number(drive.quotaUsed)
  const { pct, tone } = storageLevel(used, drive.quotaTotal)
  const reconnect = drive.status === "reconnect"
  return (
    <TreeRow
      href={locationHref({ driveId: drive.id })}
      label={drive.label}
      depth={1}
      expanded={expanded}
      onToggle={() => setExpanded(!expanded)}
      active={active && !activeFolderId}
      icon={<span className="relative"><DiskIcon size={18} /><span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full" style={{ backgroundColor: driveColor(drive.color) }} aria-hidden /></span>}
    >
      <div className="mb-1 pr-2 text-xs text-muted-foreground" style={{ paddingLeft: INDENT_PX + 28 }}>
        <div className="truncate" title={drive.email}>{reconnect ? "Needs reconnect" : drive.email}</div>
        {drive.quotaTotal ? (
          <>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`${drive.label} storage used`}>
              <div className={cn("h-full", TONE_CLASS[tone])} style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-0.5">{formatBytes(drive.quotaTotal - used)} free of {formatBytes(drive.quotaTotal)}</div>
          </>
        ) : (
          <div>{formatBytes(used)} used</div>
        )}
      </div>
      {expanded && <FolderChildren driveId={drive.id} folderId={null} depth={2} activeFolderId={activeFolderId} />}
    </TreeRow>
  )
}
