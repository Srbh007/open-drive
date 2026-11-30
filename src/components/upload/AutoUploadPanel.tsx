"use client"
// Purpose: OD-137 automatic upload — pick/drop a folder or files, ask the server where they go, show it, then start.
import * as React from "react"
import { UploadCloud, Loader2, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/api-client"
import { formatBytes } from "@/lib/format"
import { MSG } from "@/lib/messages"
import type { UploadMode, UploadPlan } from "@/lib/types"
import type { PlannedUpload } from "@/lib/use-resumable-upload"
import { pickedFromDrop, pickedFromInput, plannedUploads, planDrives, releasePlan, requestPlan, totalBytes, type PickedFile } from "./upload-plan"

type Props = {
  mode: UploadMode
  customFolderId: string | undefined
  onStart: (planned: PlannedUpload[]) => void
  /** Called after a refused plan so the page can refresh the free-space line. */
  onRefused: () => void
}

export function AutoUploadPanel({ mode, customFolderId, onStart, onRefused }: Props) {
  const [picked, setPicked] = React.useState<PickedFile[]>([])
  const [plan, setPlan] = React.useState<UploadPlan | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [isPlanning, setIsPlanning] = React.useState(false)
  const [isDragging, setIsDragging] = React.useState(false)
  const filesInput = React.useRef<HTMLInputElement>(null)
  const folderInput = React.useRef<HTMLInputElement>(null)
  const latest = React.useRef(0)
  // The plan shown but not started: its held space is freed when the person chooses again, changes mode/folder or leaves.
  const unstarted = React.useRef<string | null>(null)

  const dropUnstarted = React.useCallback(() => {
    if (unstarted.current) releasePlan(unstarted.current)
    unstarted.current = null
  }, [])

  const reset = React.useCallback(() => {
    latest.current++
    dropUnstarted()
    setPicked([])
    setPlan(null)
    setError(null)
    setIsPlanning(false)
  }, [dropUnstarted])

  // On leaving: bump the run first so a plan still in flight takes the release branch when it arrives.
  React.useEffect(() => () => {
    latest.current++
    dropUnstarted()
  }, [dropUnstarted])

  // A plan is for one mode and one custom folder; a change means choosing again.
  React.useEffect(() => reset(), [mode, customFolderId, reset])

  const choose = async (files: PickedFile[]) => {
    if (files.length === 0) return
    if (mode === "spread" && !customFolderId) {
      setError(MSG.uploadPickCustomFolderFirst)
      return
    }
    const run = ++latest.current
    dropUnstarted()
    setPicked(files)
    setPlan(null)
    setError(null)
    setIsPlanning(true)
    try {
      const result = await requestPlan(mode, files, customFolderId)
      // A plan that arrives after the person moved on is released straight away.
      if (run !== latest.current) releasePlan(result.placementId)
      else {
        unstarted.current = result.placementId
        setPlan(result)
      }
    } catch (err) {
      if (run !== latest.current) return
      setError(errorMessage(err))
      onRefused()
    } finally {
      if (run === latest.current) setIsPlanning(false)
    }
  }

  const start = () => {
    if (!plan) return
    const planned = plannedUploads(plan, picked)
    if (planned.length === 0) releasePlan(plan.placementId)
    else onStart(planned)
    unstarted.current = null // the upload queue now owns the plan and frees it when its files settle
    reset()
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    // Entries must be read before any await (see pickedFromDrop).
    void pickedFromDrop(e.dataTransfer).then(choose, (err: unknown) => setError(errorMessage(err)))
  }

  const fromInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    void choose(pickedFromInput(Array.from(e.target.files ?? [])))
    e.target.value = "" // lets the same selection be picked again
  }

  const drives = plan ? planDrives(plan) : []

  return (
    <div className="flex flex-col gap-4">
      <div
        className={`rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
          isDragging ? "border-primary bg-primary/10" : "border-border bg-card"
        }`}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
        onDragLeave={(e) => { e.preventDefault(); setIsDragging(false) }}
        onDrop={handleDrop}
      >
        <UploadCloud className="mx-auto mb-4 h-12 w-12 text-muted-foreground" aria-hidden />
        <h2 className="mb-4 text-lg font-semibold">{MSG.uploadDropAuto}</h2>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" variant="outline" className="h-11" onClick={() => folderInput.current?.click()}>{MSG.uploadSelectFolder}</Button>
          <Button type="button" variant="outline" className="h-11" onClick={() => filesInput.current?.click()}>{MSG.uploadSelectFiles}</Button>
        </div>
        <input ref={filesInput} type="file" multiple hidden onChange={fromInput} />
        <input ref={folderInput} type="file" hidden {...{ webkitdirectory: "", directory: "" }} onChange={fromInput} />
      </div>

      <div aria-live="polite" className="flex flex-col gap-3">
        {isPlanning && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {MSG.uploadPlanning}
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {error}
          </p>
        )}
        {plan && (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm">
                <span className="font-semibold">{MSG.uploadTotal(picked.length, formatBytes(plan.totalBytes))}</span>
                <span className="ml-2 text-muted-foreground">
                  {plan.mode === "whole" ? MSG.uploadGoesTo(drives[0] ?? "") : MSG.uploadSpreadSummary(plan.assignments.length, drives.length)}
                </span>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="ghost" className="h-11" onClick={reset}>{MSG.uploadChooseAgain}</Button>
                <Button type="button" className="h-11" onClick={start}>{MSG.uploadStart}</Button>
              </div>
            </div>
            {plan.mode === "spread" && (
              <ul className="od-scroll max-h-64 divide-y divide-border overflow-y-auto text-sm">
                {plan.assignments.map((a) => (
                  <li key={a.path} className="flex items-center justify-between gap-3 py-1.5">
                    <span className="min-w-0 truncate">{a.path}</span>
                    <span className="shrink-0 rounded-sm bg-muted px-2 py-0.5 text-xs text-muted-foreground">{MSG.uploadGoesTo(a.driveLabel)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!plan && !isPlanning && picked.length > 0 && (
          <p className="text-sm text-muted-foreground">{MSG.uploadTotal(picked.length, formatBytes(totalBytes(picked)))}</p>
        )}
      </div>
    </div>
  )
}
