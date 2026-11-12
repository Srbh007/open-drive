"use client"
// Purpose: Details pane — preview thumbnail, properties and actions for the selection. Right column on desktop,
// bottom sheet ≤ 1024 px (design.md §3 DetailsPane, §4).
import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { CaptionEditor } from "@/components/files/CaptionEditor"
import { TagInput } from "@/components/files/TagInput"
import { FavoriteStar } from "@/components/files/FavoriteStar"
import { X } from "lucide-react"
import { driveColor } from "@/lib/drive-color"
import { formatBytes, formatDate } from "@/lib/format"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { CommandId } from "./commands"
import { COMMAND_ITEMS } from "./command-items"
import { useExplorer } from "./explorer-context"
import { typeLabel } from "./icons/file-kind"
import { useExplorerStore } from "./store"
import { ItemThumb } from "./views/ItemCell"

const ACTIONS: CommandId[] = ["open", "download", "shareEdit", "shareRaw", "editInGoogle", "rename", "delete"]

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{value}</dd>
    </>
  )
}

function durationText(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

type Annotation = { caption: string | null; tags: string[]; favorite: boolean }

/** Caption and tags (prd F9); editable where the user can edit the Drive. */
function Annotations({ fileId, canEdit }: { fileId: string; canEdit: boolean }) {
  const { data } = useQuery({ queryKey: ["annotations", fileId], queryFn: () => api.get<Annotation>(API.fileAnnotations(fileId)), staleTime: 60_000 })
  if (!data) return null
  return (
    <div className="flex flex-col gap-2 text-sm">
      <CaptionEditor key={`c-${fileId}`} fileId={fileId} initialCaption={data.caption} canEdit={canEdit} />
      <TagInput key={`t-${fileId}`} fileId={fileId} initialTags={data.tags} canEdit={canEdit} />
    </div>
  )
}

function Body() {
  const { selected, drives, states, run } = useExplorer()
  if (selected.length === 0) return <p className="p-4 text-center text-muted-foreground">{MSG.selectForDetails}</p>
  if (selected.length > 1) {
    const size = selected.filter((f) => !f.isFolder).reduce((sum, f) => sum + Number(f.size), 0)
    return <p className="p-4 text-center text-muted-foreground">{selected.length} items selected{size > 0 ? ` · ${formatBytes(size)}` : ""}</p>
  }
  const file = selected[0]
  const drive = drives.find((d) => d.id === file.driveAccountId)
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex aspect-video items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
        <ItemThumb item={file} size={96} thumb="l" fill={file.hasThumbnail} />
      </div>
      <div className="flex items-start justify-between gap-2">
        <h2 className="break-words text-lg font-semibold">{file.name}</h2>
        {!file.isFolder && <FavoriteStar fileId={file.id} />}
      </div>
      <div className="flex flex-wrap gap-1">
        {ACTIONS.filter((id) => states[id].enabled).map((id) => {
          const Icon = COMMAND_ITEMS[id].icon
          return (
            <button key={id} type="button" className="od-toolbar-btn od-focus border border-border" onClick={() => run(id)}>
              <Icon className="h-4 w-4" aria-hidden /> {COMMAND_ITEMS[id].label}
            </button>
          )
        })}
      </div>
      {!file.isFolder && <Annotations fileId={file.id} canEdit={Boolean(drive?.canEdit)} />}
      <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-sm">
        <Row label="Type" value={typeLabel(file.mimeType, file.name, file.isFolder)} />
        {!file.isFolder && <Row label="Size" value={formatBytes(Number(file.size))} />}
        <Row label="Date modified" value={formatDate(file.modifiedAt) || "—"} />
        {file.width && file.height ? <Row label="Dimensions" value={`${file.width} × ${file.height}`} /> : null}
        {file.durationMs ? <Row label="Length" value={durationText(file.durationMs)} /> : null}
        {file.title ? <Row label="Title" value={file.title} /> : null}
        <Row
          label="Drive"
          value={drive ? <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: driveColor(drive.color) }} aria-hidden />{drive.label}</span> : "—"}
        />
      </dl>
    </div>
  )
}

export function DetailsPane() {
  const open = useExplorerStore((s) => s.detailsOpen)
  const toggle = useExplorerStore((s) => s.toggleDetails)
  if (!open) return null
  return (
    <aside
      aria-label="Details"
      className={cn(
        "od-scroll flex shrink-0 flex-col overflow-y-auto border-border bg-card",
        "min-[1025px]:w-[320px] min-[1025px]:border-l",
        "max-[1025px]:fixed max-[1025px]:inset-x-0 max-[1025px]:bottom-0 max-[1025px]:z-40 max-[1025px]:max-h-[60dvh] max-[1025px]:rounded-t-lg max-[1025px]:border-t max-[1025px]:shadow-menu",
      )}
    >
      <div className="flex items-center justify-between border-b border-border px-4 py-2">
        <span className="font-semibold">Details</span>
        <button type="button" className="od-toolbar-btn od-focus" aria-label="Close details pane" title="Close" onClick={() => toggle(false)}>
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <Body />
    </aside>
  )
}
