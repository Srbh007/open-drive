"use client"
// Purpose: the "Sync" button at the top of every explorer page (OD-138): asks the server to sync every Drive now, says
// how many started, and keeps the Drive list polling for a minute so new files appear on their own.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { api, ApiError } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { SyncRequestResult } from "@/lib/types"
import { queryKeys, useDrives, watchSync } from "@/components/explorer/use-explorer-data"

export function SyncButton({ className }: { className?: string }) {
  const qc = useQueryClient()
  const { data: drives } = useDrives()
  const [busy, setBusy] = React.useState(false)
  const spinning = busy || Boolean(drives?.some((d) => d.isSyncing))

  const sync = async () => {
    setBusy(true)
    try {
      const result = await api.post<SyncRequestResult>(API.drivesSync, {})
      watchSync()
      void qc.invalidateQueries({ queryKey: queryKeys.drives })
      if (result.started.length > 0) toast.success(MSG.syncStarted(result.started.length))
      else toast(MSG.syncNothingToDo)
    } catch (err) {
      // 429: a sync just ran; the server says when to try again.
      toast.error(err instanceof ApiError && err.status === 429 ? err.message || MSG.syncThrottled : MSG.syncFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      type="button"
      className={cn("od-toolbar-btn od-focus min-h-11 min-w-11", className)}
      aria-label={MSG.syncNowLabel}
      title={MSG.syncNowLabel}
      aria-busy={spinning || undefined}
      disabled={busy}
      onClick={() => void sync()}
    >
      <RefreshCw className={cn("h-4 w-4", spinning && "animate-spin motion-reduce:animate-none")} aria-hidden />
      <span className="hidden md:inline">{MSG.syncNow}</span>
    </button>
  )
}
