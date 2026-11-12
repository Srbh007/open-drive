"use client"
// Purpose: pick one or more folders by browsing Drives (items API with foldersOnly), for API keys and webhooks.
import * as React from "react"
import { ChevronRight, X } from "lucide-react"
import { DiskIcon, FolderIcon } from "@/components/explorer/icons/FileTypeIcon"
import { useDrives, useFolderItems } from "@/components/explorer/use-explorer-data"
import { cn } from "@/lib/utils"

export type PickedFolder = { id: string; name: string }
type Crumb = { id: string | null; name: string }

const BY_NAME = { key: "name", dir: "asc" } as const

type Props = { value: PickedFolder[]; onChange: (next: PickedFolder[]) => void; max?: number; single?: boolean }

export function FolderPicker({ value, onChange, max = 20, single = false }: Props) {
  const { data: drives = [], isLoading: drivesLoading } = useDrives()
  const [driveId, setDriveId] = React.useState<string | null>(null)
  const [trail, setTrail] = React.useState<Crumb[]>([])
  const folderId = trail.at(-1)?.id ?? null
  const q = useFolderItems(driveId, folderId, BY_NAME, { foldersOnly: true })
  const folders = q.data?.pages.flatMap((p) => p.data) ?? []
  const picked = new Set(value.map((v) => v.id))

  const toggle = (f: PickedFolder) => {
    if (picked.has(f.id)) return onChange(value.filter((v) => v.id !== f.id))
    if (single) return onChange([f])
    if (value.length < max) onChange([...value, f])
  }
  const openDrive = (id: string, label: string) => {
    setDriveId(id)
    setTrail([{ id: null, name: label }])
  }

  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1" aria-label="Selected folders">
          {value.map((f) => (
            <li key={f.id} className="flex items-center gap-1 rounded-sm bg-selected px-2 py-0.5 text-sm">
              <FolderIcon size={14} /> {f.name}
              <button type="button" aria-label={`Remove ${f.name}`} className="rounded-sm hover:bg-accent" onClick={() => toggle(f)}><X className="h-3 w-3" aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="rounded-md border border-border">
        <div className="flex flex-wrap items-center gap-0.5 border-b border-border px-2 py-1 text-xs">
          <button type="button" className="rounded-sm px-1 hover:bg-accent" onClick={() => { setDriveId(null); setTrail([]) }}>Drives</button>
          {trail.map((c, i) => (
            <span key={`${c.id}-${i}`} className="flex items-center">
              <ChevronRight className="h-3 w-3 text-muted-foreground" aria-hidden />
              <button type="button" className="rounded-sm px-1 hover:bg-accent" onClick={() => setTrail(trail.slice(0, i + 1))}>{c.name}</button>
            </span>
          ))}
        </div>
        <ul className="od-scroll max-h-52 overflow-y-auto p-1" aria-label="Folders">
          {!driveId && drivesLoading && <li className="px-2 py-1 text-xs text-muted-foreground">Loading…</li>}
          {!driveId && drives.map((d) => (
            <li key={d.id}>
              <button type="button" className="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent" onClick={() => openDrive(d.id, d.label)}>
                <DiskIcon size={16} /> {d.label}
              </button>
            </li>
          ))}
          {driveId && q.isLoading && <li className="px-2 py-1 text-xs text-muted-foreground">Loading…</li>}
          {driveId && !q.isLoading && folders.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground">No folders here</li>}
          {driveId && folders.map((f) => (
            <li key={f.id} className={cn("flex h-8 items-center gap-2 rounded-sm px-2 text-sm hover:bg-accent", picked.has(f.id) && "bg-selected")}>
              <input type={single ? "radio" : "checkbox"} aria-label={`Choose ${f.name}`} checked={picked.has(f.id)} onChange={() => toggle({ id: f.id, name: f.name })} />
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setTrail([...trail, { id: f.id, name: f.name }])} title="Open folder">
                <FolderIcon size={16} /> <span className="truncate">{f.name}</span>
                <ChevronRight className="ml-auto h-3 w-3 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
          {driveId && q.hasNextPage && (
            <li><button type="button" className="px-2 text-xs text-primary hover:underline" onClick={() => void q.fetchNextPage()}>Show more</button></li>
          )}
        </ul>
      </div>
    </div>
  )
}
