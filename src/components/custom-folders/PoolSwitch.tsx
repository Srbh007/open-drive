"use client"
// Purpose: the per-Drive "Use for automatic uploads" switch in Settings (OD-137 D4). It flips at once, sends
// PATCH /drives/:id { inPool }, and on failure goes back to the value from before that request; an answer to an older
// request (the person clicked again meanwhile) is ignored, so fast double toggles never roll back the wrong value.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { DriveSummary } from "@/lib/types"
import { queryKeys } from "@/components/explorer/use-explorer-data"

export function PoolSwitch({ drive }: { drive: DriveSummary }) {
  const qc = useQueryClient()
  const latest = React.useRef(0)
  const disabled = drive.access !== "drive"
  const on = Boolean(drive.inPool)
  const hint = disabled ? MSG.poolSwitchFolderOnly : MSG.poolSwitchHint

  const put = (value: boolean) =>
    qc.setQueryData<DriveSummary[]>(queryKeys.drives, (prev) => prev?.map((d) => (d.id === drive.id ? { ...d, inPool: value } : d)))

  const toggle = async () => {
    const before = on
    const request = ++latest.current
    put(!before)
    try {
      await api.patch<unknown>(API.drive(drive.id), { inPool: !before })
      if (request === latest.current) void qc.invalidateQueries({ queryKey: ["storage-pool"] })
    } catch (err) {
      if (request !== latest.current) return
      put(before)
      toast.error(errorMessage(err))
    }
  }

  const hintId = `pool-hint-${drive.id}`
  // The tooltip sits on a wrapper: browsers show no title on a disabled button.
  return (
    <span title={hint} className="inline-flex">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${MSG.poolSwitch}: ${drive.label}`}
        aria-describedby={hintId}
        disabled={disabled}
        onClick={() => void toggle()}
        className="od-focus inline-flex min-h-11 min-w-11 items-center justify-center rounded-md disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span aria-hidden className={cn("relative inline-flex h-5 w-9 items-center rounded-full border border-border transition-colors", on ? "bg-primary" : "bg-muted")}>
          <span className={cn("absolute h-4 w-4 rounded-full bg-card shadow-menu transition-transform", on ? "translate-x-4" : "translate-x-0.5")} />
        </span>
      </button>
      <span id={hintId} className="sr-only">{hint}</span>
    </span>
  )
}
