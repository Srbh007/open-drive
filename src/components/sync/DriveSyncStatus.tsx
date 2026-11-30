"use client"
// Purpose: a Drive's sync state for Settings (OD-138): Scanning… / Up to date / Sync failed, plus when it last synced.
// The date is formatted only after mount: the server's time zone differs from the browser's (hydration error 418).
import * as React from "react"
import { Badge } from "@/components/ui/badge"
import { formatDate } from "@/lib/format"
import { MSG } from "@/lib/messages"
import type { DriveSummary } from "@/lib/types"

/** A running scan wins; otherwise the last sync's outcome (the server keeps the error text, the API sends a flag). */
export function syncLabel(drive: Pick<DriveSummary, "isSyncing" | "syncError">): string {
  if (drive.isSyncing) return MSG.syncStatusScanning
  return drive.syncError ? MSG.syncStatusError : MSG.syncStatusSynced
}

export function DriveSyncStatus({ drive }: { drive: DriveSummary }) {
  const [when, setWhen] = React.useState<string | null>(null)
  React.useEffect(() => setWhen(drive.lastSyncedAt ? formatDate(drive.lastSyncedAt) : ""), [drive.lastSyncedAt])
  const label = syncLabel(drive)
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={label === MSG.syncStatusError ? "destructive" : "secondary"}>{label}</Badge>
      {/* Same height before and after mount so the row does not move. */}
      <span className="min-h-4 text-xs text-muted-foreground">{when === null ? "" : when ? MSG.syncLastSynced(when) : MSG.syncNever}</span>
    </div>
  )
}
