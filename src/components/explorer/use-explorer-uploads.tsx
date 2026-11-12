"use client"
// Purpose: Upload files / Upload folder / drag-and-drop into the open folder, with a small progress tray.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { X } from "lucide-react"
import { errorMessage } from "@/lib/api-client"
import { MSG } from "@/lib/messages"
import { useResumableUpload, type UploadState } from "@/lib/use-resumable-upload"
import { createFolderTree, planFolderUpload } from "./upload-folder"
import { queryKeys } from "./use-explorer-data"

export function useExplorerUploads(driveId: string | null, folderId: string | null) {
  const qc = useQueryClient()
  const { uploads, addUploads, cancelUpload } = useResumableUpload(driveId ?? "", folderId ?? undefined)
  const filesInput = React.useRef<HTMLInputElement>(null)
  const folderInput = React.useRef<HTMLInputElement>(null)
  const done = uploads.filter((u) => u.status === "success").length

  React.useEffect(() => {
    if (done > 0 && driveId) void qc.invalidateQueries({ queryKey: queryKeys.itemsOfDrive(driveId) })
  }, [done, driveId, qc])

  const pick = React.useCallback((kind: "files" | "folder") => (kind === "files" ? filesInput : folderInput).current?.click(), [])

  const addFolder = React.useCallback(
    async (files: File[]) => {
      if (!driveId) return
      try {
        const plan = planFolderUpload(files.map((f) => f.webkitRelativePath || f.name))
        const ids = await createFolderTree(driveId, folderId, plan.folders)
        const groups = new Map<string, File[]>()
        files.forEach((f, i) => groups.set(plan.fileDirs[i], [...(groups.get(plan.fileDirs[i]) ?? []), f]))
        for (const [dir, group] of groups) addUploads(group, ids.get(dir) ?? folderId ?? undefined)
        void qc.invalidateQueries({ queryKey: queryKeys.itemsOfDrive(driveId) })
      } catch (err) {
        toast.error(errorMessage(err))
      }
    },
    [addUploads, driveId, folderId, qc],
  )

  const inputs = (
    <>
      <input ref={filesInput} type="file" multiple hidden onChange={(e) => { addUploads(Array.from(e.target.files ?? [])); e.target.value = "" }} />
      <input
        ref={folderInput}
        type="file"
        hidden
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => { void addFolder(Array.from(e.target.files ?? [])); e.target.value = "" }}
      />
    </>
  )
  return { uploads, addUploads, cancelUpload, pick, inputs }
}

export function UploadTray({ uploads, onCancel }: { uploads: UploadState[]; onCancel: (id: string) => void }) {
  const active = uploads.filter((u) => u.status !== "success")
  const finished = uploads.length - active.length
  if (active.length === 0) return null
  return (
    <div role="status" className="fixed bottom-8 right-4 z-30 w-72 rounded-lg border border-border bg-popover p-2 shadow-menu">
      <div className="px-1 pb-1 text-xs text-muted-foreground">{finished > 0 ? MSG.uploadDone(finished) : "Uploading"} · {active.length} left</div>
      <ul className="od-scroll max-h-48 overflow-y-auto">
        {active.map((u) => (
          <li key={u.id} className="flex items-center gap-2 px-1 py-1 text-sm">
            <div className="min-w-0 flex-1">
              <div className="truncate">{u.file.name}</div>
              {u.status === "error" ? (
                <div className="truncate text-xs text-danger">{u.error}</div>
              ) : (
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-border"><div className="h-full bg-primary" style={{ width: `${u.progress}%` }} /></div>
              )}
            </div>
            <button type="button" className="od-toolbar-btn od-focus h-6 px-1" aria-label={`Cancel ${u.file.name}`} onClick={() => onCancel(u.id)}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
