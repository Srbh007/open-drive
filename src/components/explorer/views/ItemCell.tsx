"use client"
// Purpose: one explorer item in any view (tile, icon, list row, details row, gallery square) with inline rename.
import * as React from "react"
import { API } from "@/lib/api-routes"
import { driveColor } from "@/lib/drive-color"
import { formatBytes, formatDate } from "@/lib/format"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { DriveSummary, FileItem, LocatedFileItem } from "@/lib/types"
import { isTempId } from "../optimistic"
import { FileTypeIcon } from "../icons/FileTypeIcon"
import { fileKind, typeLabel } from "../icons/file-kind"
import type { ViewLayout } from "./layout"

export const DETAILS_COLUMNS = "grid-cols-[minmax(0,1fr)_96px] sm:grid-cols-[minmax(0,1fr)_170px_96px] lg:grid-cols-[minmax(0,1fr)_170px_200px_96px_160px]"

type ThumbProps = { item: FileItem; size: number; thumb: "s" | "m" | "l"; fill?: boolean }

/** Thumbnail when Google has one (lazy, only rendered for visible cells), otherwise our icon. */
export function ItemThumb({ item, size, thumb, fill }: ThumbProps) {
  const [failed, setFailed] = React.useState(false)
  const kind = fileKind(item.mimeType, item.name, item.isFolder)
  if (item.hasThumbnail && !item.isFolder && !failed) {
    return (
      <img
        src={API.fileThumbnail(item.id, thumb)}
        alt={item.name}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={cn("shrink-0 rounded-sm object-cover", fill ? "h-full w-full" : "")}
        style={fill ? undefined : { width: size, height: size, objectFit: "contain" }}
      />
    )
  }
  return <FileTypeIcon kind={kind} size={size} />
}

function RenameBox({ item, onDone, className }: { item: FileItem; onDone: (name: string | null) => void; className?: string }) {
  const ref = React.useRef<HTMLInputElement>(null)
  // Enter commits and unmounts the box; some browsers then fire blur too, so commit only once.
  const committed = React.useRef(false)
  const finish = (name: string | null) => {
    if (committed.current) return
    committed.current = true
    onDone(name)
  }
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    const dot = item.isFolder ? -1 : item.name.lastIndexOf(".")
    el.setSelectionRange(0, dot > 0 ? dot : item.name.length)
  }, [item])
  return (
    <input
      ref={ref}
      aria-label="New name"
      defaultValue={item.name}
      className={cn("w-full min-w-0 rounded-sm border border-primary bg-card px-1 text-foreground outline-none", className)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Enter") finish(e.currentTarget.value)
        if (e.key === "Escape") finish(null)
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  )
}

type CellProps = {
  item: FileItem
  layout: ViewLayout
  drive: DriveSummary | undefined
  selected: boolean
  focused: boolean
  isCut: boolean
  renaming: boolean
  onRenameDone: (item: FileItem, name: string | null) => void
}

function Name({ item, renaming, onRenameDone, className }: Pick<CellProps, "item" | "renaming" | "onRenameDone"> & { className?: string }) {
  if (renaming) return <RenameBox item={item} onDone={(name) => onRenameDone(item, name)} />
  return <span className={className} title={item.name}>{item.name}</span>
}

/** Folders and Google Docs/Sheets/Slides have no byte size (Google reports 0), so show nothing — like Windows. */
function sizeText(item: FileItem): string {
  return item.isFolder || item.mimeType.startsWith("application/vnd.google-apps.") ? "" : formatBytes(item.size)
}

/** Search results and custom-folder files say where they really live (OD-137 D1, D8). */
function isLocated(item: FileItem): item is LocatedFileItem {
  return "driveLabel" in item && typeof item.driveLabel === "string"
}

function whereText(item: FileItem): string | undefined {
  return isLocated(item) ? MSG.searchResultWhere(item.driveLabel, item.path || "/") : undefined
}

/** Small Drive badge (colour dot + label); the colour always appears with its label (design.md §5). */
function DriveBadge({ item, drive }: { item: LocatedFileItem; drive: DriveSummary | undefined }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      {drive && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: driveColor(drive.color) }} aria-hidden />}
      <span className="truncate">{MSG.inDrive(item.driveLabel)}</span>
    </span>
  )
}

function CellBody(props: CellProps) {
  const { item, layout, drive } = props
  if (layout.kind === "tile") {
    return (
      <div className="flex h-full items-center gap-3 px-2">
        <ItemThumb item={item} size={layout.icon} thumb={layout.thumb} />
        <div className="flex min-w-0 flex-1 flex-col leading-5">
          <Name {...props} className="truncate text-foreground" />
          <span className="truncate text-xs text-muted-foreground">{typeLabel(item.mimeType, item.name, item.isFolder)}</span>
          {isLocated(item) ? <DriveBadge item={item} drive={drive} /> : !item.isFolder && layout.cellH > 60 && <span className="truncate text-xs text-muted-foreground">{sizeText(item)}</span>}
        </div>
      </div>
    )
  }
  if (layout.kind === "icon" || layout.kind === "gallery") {
    const square = layout.kind === "gallery"
    return (
      <div className="flex h-full flex-col items-center gap-1 p-1.5 text-center">
        <div className={cn("flex items-center justify-center overflow-hidden", square && "w-full flex-1 rounded-sm bg-muted")} style={square ? undefined : { height: layout.icon, width: layout.icon }}>
          <ItemThumb item={item} size={square ? layout.icon : layout.icon} thumb={layout.thumb} fill={square && item.hasThumbnail} />
        </div>
        <Name {...props} className={cn("w-full text-xs text-foreground", square ? "truncate" : "od-truncate-2")} />
      </div>
    )
  }
  if (layout.kind === "row") {
    return (
      <div className="flex h-full items-center gap-2 px-1.5">
        <ItemThumb item={item} size={16} thumb="s" />
        <Name {...props} className="truncate text-foreground" />
        {isLocated(item) && <span className="ml-auto max-w-[45%] shrink-0"><DriveBadge item={item} drive={drive} /></span>}
      </div>
    )
  }
  return (
    <div className={cn("grid h-full items-center gap-3 px-2", DETAILS_COLUMNS)}>
      <div className="flex min-w-0 items-center gap-2">
        <ItemThumb item={item} size={16} thumb="s" />
        <Name {...props} className="truncate text-foreground" />
      </div>
      <span className="hidden truncate text-muted-foreground sm:block"><LocalDate value={item.modifiedAt} /></span>
      <span className="hidden truncate text-muted-foreground lg:block">{typeLabel(item.mimeType, item.name, item.isFolder)}</span>
      <span className="truncate text-right text-muted-foreground">{sizeText(item)}</span>
      <span className="hidden min-w-0 items-center gap-1.5 text-muted-foreground lg:flex">
        {drive && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: driveColor(drive.color) }} aria-hidden />}
        <span className="truncate">{drive?.label ?? ""}</span>
      </span>
    </div>
  )
}

const noopSubscribe = () => () => {}
/** Date in the viewer's time zone, rendered only after hydration: the server's zone differs, so printing it in the first HTML
 * would cause a hydration mismatch on server-prefetched pages (Home, custom folders). */
function LocalDate({ value }: { value: Date | string | null }) {
  const hydrated = React.useSyncExternalStore(noopSubscribe, () => true, () => false)
  const d = value ? new Date(value) : null
  const iso = d && !isNaN(d.getTime()) ? d.toISOString() : undefined
  return <time dateTime={iso} suppressHydrationWarning>{hydrated ? formatDate(value) : ""}</time>
}

/** Memoised so a selection change re-renders only the cells whose state changed (performance.md #8). */
export const ItemCell = React.memo(function ItemCell(props: CellProps) {
  const { item, selected, focused, isCut } = props
  const pending = isTempId(item.id) // placeholder folder waiting for the server
  return (
    <div
      role="gridcell"
      data-item-id={item.id}
      aria-selected={selected}
      aria-label={item.name}
      title={whereText(item)}
      tabIndex={focused ? 0 : -1}
      data-cut={isCut}
      aria-busy={pending || undefined}
      className={cn("od-item od-touch h-full w-full cursor-default text-base", pending && "pointer-events-none opacity-50")}
    >
      <CellBody {...props} />
    </div>
  )
})
