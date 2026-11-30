// Purpose: OD-137 automatic uploads — collect picked/dropped files with their folder paths, ask the server for a plan, pair the plan with the files.
import { api } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import type { UploadMode, UploadPlan, UploadPlanFile } from "@/lib/types"
import type { PlannedUpload } from "@/lib/use-resumable-upload"

/** A file plus its path inside the upload ("Project/src/a.ts"; a single file is just its name). */
export type PickedFile = { file: File; path: string }

/** Files from an <input type="file">; a folder pick (webkitdirectory) carries webkitRelativePath. */
export function pickedFromInput(files: readonly File[]): PickedFile[] {
  return files.map((file) => ({ file, path: file.webkitRelativePath || file.name }))
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject))
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject))
}

async function walkEntry(entry: FileSystemEntry, prefix: string, out: PickedFile[]): Promise<void> {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name
  if (entry.isFile) {
    // isFile is true only for FileSystemFileEntry (File and Directory API).
    out.push({ file: await entryFile(entry as FileSystemFileEntry), path })
    return
  }
  if (!entry.isDirectory) return
  // isDirectory is true only for FileSystemDirectoryEntry.
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  // readEntries returns at most ~100 entries per call; loop until it returns none.
  for (let batch = await readEntries(reader); batch.length > 0; batch = await readEntries(reader)) {
    for (const child of batch) await walkEntry(child, path, out)
  }
}

/**
 * Files from a drop, keeping dropped folders' structure. Entries must be taken synchronously
 * inside the drop handler (the DataTransfer empties afterwards), so call this before any await.
 */
export function pickedFromDrop(dt: DataTransfer): Promise<PickedFile[]> {
  const entries = Array.from(dt.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => entry !== null)
  if (entries.length === 0) return Promise.resolve(pickedFromInput(Array.from(dt.files)))
  return (async () => {
    const out: PickedFile[] = []
    for (const entry of entries) await walkEntry(entry, "", out)
    return out
  })()
}

export function totalBytes(picked: readonly PickedFile[]): number {
  return picked.reduce((sum, p) => sum + p.file.size, 0)
}

/** POST /uploads/plan: the server picks the Drive(s) and reserves the space. */
export function requestPlan(mode: UploadMode, picked: readonly PickedFile[], customFolderId?: string): Promise<UploadPlan> {
  const files: UploadPlanFile[] = picked.map((p) => ({ path: p.path, size: p.file.size }))
  return api.post<UploadPlan>(API.uploadPlan, { mode, customFolderId: mode === "spread" ? customFolderId : undefined, files })
}

/** DELETE /uploads/plan/:id: frees the space a plan still holds. Fire-and-forget; the server also expires it after 24 h. */
export function releasePlan(placementId: string): void {
  api.del<{ released: number }>(API.uploadPlanCancel(placementId)).catch(() => {
    // Best effort: nothing to show the person if this fails.
  })
}

/** Pairs each plan assignment with its file (by path) for the upload queue. */
export function plannedUploads(plan: UploadPlan, picked: readonly PickedFile[]): PlannedUpload[] {
  const byPath = new Map(picked.map((p) => [p.path, p.file]))
  return plan.assignments.flatMap((a) => {
    const file = byPath.get(a.path)
    if (!file) return []
    return [{ file, driveAccountId: a.driveAccountId, folderId: a.folderId, placementId: plan.placementId, destination: a.driveLabel }]
  })
}

/** Distinct Drives an upload plan uses, in first-use order. */
export function planDrives(plan: UploadPlan): string[] {
  return [...new Set(plan.assignments.map((a) => a.driveLabel))]
}
