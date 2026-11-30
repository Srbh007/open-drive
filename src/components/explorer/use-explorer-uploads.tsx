"use client"
// Purpose: Upload files / Upload folder / drag-and-drop into the open folder, on the portal-wide upload queue
// (OD-138), so explorer uploads keep running across pages and show in the UploadDock.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { errorMessage } from "@/lib/api-client"
import { useUploads } from "@/components/upload/UploadsProvider"
import { createFolderTree, planFolderUpload } from "./upload-folder"
import { queryKeys } from "./use-explorer-data"

export function useExplorerUploads(driveId: string | null, folderId: string | null) {
  const qc = useQueryClient()
  const { uploads, addUploadsTo, cancelUpload } = useUploads()
  // Files go to the Drive/folder open when they were added; navigating away mid-queue never redirects them.
  const addUploads = React.useCallback(
    (files: File[], targetFolderId?: string) => {
      if (!driveId || files.length === 0) return
      addUploadsTo(driveId, files, targetFolderId ?? folderId ?? undefined)
    },
    [addUploadsTo, driveId, folderId],
  )
  const filesInput = React.useRef<HTMLInputElement>(null)
  const folderInput = React.useRef<HTMLInputElement>(null)
  const done = uploads.filter((u) => u.status === "success").length

  // The queue is shared and outlives this view: refresh only when a file finishes while this folder is open, not on mount.
  const seenDone = React.useRef(done)
  React.useEffect(() => {
    if (done > seenDone.current && driveId) void qc.invalidateQueries({ queryKey: queryKeys.itemsOfDrive(driveId) })
    seenDone.current = done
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
