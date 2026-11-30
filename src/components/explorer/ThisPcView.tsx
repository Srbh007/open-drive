"use client"
// Purpose: "This PC" — every visible Drive as a disk tile with label, account, storage bar and "Scanning…" while it syncs,
// plus the Sync button (OD-138).
import Link from "next/link"
import { driveColor } from "@/lib/drive-color"
import { formatBytes } from "@/lib/format"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { DriveSummary } from "@/lib/types"
import { DiskIcon } from "./icons/FileTypeIcon"
import { locationHref } from "./location"
import { storageLevel } from "./NavTree"
import { StatusBar } from "./StatusBar"
import { SyncButton } from "@/components/sync/SyncButton"

const TONE_CLASS = { normal: "bg-primary", warning: "bg-warning", danger: "bg-danger" } as const

export function DiskTile({ drive }: { drive: DriveSummary }) {
  const used = Number(drive.quotaUsed)
  const { pct, tone } = storageLevel(used, drive.quotaTotal)
  return (
    <Link href={locationHref({ driveId: drive.id })} className="od-item od-focus flex items-center gap-3 p-2">
      <DiskIcon size={48} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: driveColor(drive.color) }} aria-hidden />
          <span className="truncate text-foreground">{drive.label}</span>
          {drive.isSyncing && <span role="status" className="ml-auto shrink-0 rounded-sm bg-muted px-1.5 text-xs text-muted-foreground">{MSG.syncStatusScanning}</span>}
        </div>
        <div className="truncate text-xs text-muted-foreground">{drive.status === "reconnect" ? "Needs reconnect" : drive.email}</div>
        {drive.access === "folders" ? (
          <div className="text-xs text-muted-foreground">Shared folders only</div>
        ) : drive.quotaTotal ? (
          <>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-border"><div className={cn("h-full", TONE_CLASS[tone])} style={{ width: `${pct}%` }} /></div>
            <div className="text-xs text-muted-foreground">{formatBytes(drive.quotaTotal - used)} free of {formatBytes(drive.quotaTotal)}</div>
          </>
        ) : (
          <div className="text-xs text-muted-foreground">{formatBytes(used)} used</div>
        )}
      </div>
    </Link>
  )
}

export function ThisPcView({ drives, isLoading = false }: { drives: readonly DriveSummary[]; isLoading?: boolean }) {
  return (
    <>
      <div className="od-scroll min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{isLoading ? "Drives" : `Drives (${drives.length})`}</h2>
          {/* This PC has no command bar, so the Sync button sits here (OD-138). */}
          <SyncButton />
        </div>
        {isLoading ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2" aria-busy="true" aria-label="Loading Drives">
            {[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-md bg-muted" />)}
          </div>
        ) : drives.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground">
            <p>{MSG.noDrives}</p>
            <Link href="/settings" className="od-focus mt-2 inline-block text-primary hover:underline">{MSG.connectDrive}</Link>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-2">
            {drives.map((d) => <DiskTile key={d.id} drive={d} />)}
          </div>
        )}
      </div>
      <StatusBar total={drives.length} selected={[]} />
    </>
  )
}
