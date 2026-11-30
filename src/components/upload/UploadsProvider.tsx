"use client"
// Purpose: one upload queue for the whole portal (OD-138 S3) — lives in the portal layout, so leaving the Upload page
// keeps uploads running and listed; refreshes lists when a batch finishes and asks before the tab closes mid-upload.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { customFolderKeys } from "@/components/custom-folders/keys"
import { MSG } from "@/lib/messages"
import { useResumableUpload } from "@/lib/use-resumable-upload"
import { STORAGE_POOL_KEY } from "./keys"

// `addUploads` is left out on purpose: the shared queue has no Drive of its own, so every add must name one.
type UploadsContextValue = Omit<ReturnType<typeof useResumableUpload>, "addUploads"> & {
  /** Bytes-weighted progress of every upload in the list, 0–100. */
  overall: number
  /** Uploads queued or running. */
  activeCount: number
}

const UploadsContext = React.createContext<UploadsContextValue | null>(null)

export function useUploads(): UploadsContextValue {
  const value = React.useContext(UploadsContext)
  if (!value) throw new Error("useUploads must be used inside UploadsProvider")
  return value
}

export function UploadsProvider({ children }: { children: React.ReactNode }) {
  // No Drive of its own: every add names its Drive (addUploadsTo / addPlannedUploads).
  const queue = useResumableUpload("")
  const { uploads } = queue
  const qc = useQueryClient()

  const doneCount = uploads.filter((u) => u.status === "success").length
  const activeCount = uploads.filter((u) => u.status === "pending" || u.status === "uploading").length
  const totalSize = uploads.reduce((sum, u) => sum + u.file.size, 0)
  const sentSize = uploads.reduce((sum, u) => sum + (u.file.size * u.progress) / 100, 0)
  const overall = totalSize > 0 ? Math.round((sentSize / totalSize) * 100) : 0

  // Once per batch (when the queue empties), not once per file: a 2,000-file project would refetch 2,000 times.
  const refreshedAt = React.useRef(0)
  React.useEffect(() => {
    // Deleting a finished row lowers doneCount; follow it down so the next finished batch still refreshes.
    refreshedAt.current = Math.min(refreshedAt.current, doneCount)
    if (activeCount > 0 || doneCount <= refreshedAt.current) return
    refreshedAt.current = doneCount
    for (const key of [["items"], ["dashboard"], ["gallery"], ["links"], ["drives"], customFolderKeys.all, STORAGE_POOL_KEY]) void qc.invalidateQueries({ queryKey: key })
  }, [activeCount, doneCount, qc])

  // Closing or reloading the tab stops browser uploads; ask first while any is queued or running.
  React.useEffect(() => {
    if (activeCount === 0) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = MSG.uploadLeaveWarning // older browsers show/require a returnValue
      return MSG.uploadLeaveWarning
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [activeCount])

  const { addUploadsTo, addPlannedUploads, retryUpload, cancelUpload, cancelAll, updateTitle } = queue
  // The callbacks are stable, so the value changes only when the list or its progress does.
  const value = React.useMemo(
    () => ({ uploads, addUploadsTo, addPlannedUploads, retryUpload, cancelUpload, cancelAll, updateTitle, overall, activeCount }),
    [uploads, addUploadsTo, addPlannedUploads, retryUpload, cancelUpload, cancelAll, updateTitle, overall, activeCount],
  )
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>
}
