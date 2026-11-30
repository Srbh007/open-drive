"use client"
// Purpose: the upload screen (client part) — automatic project / custom-folder uploads (OD-137) or a chosen Drive, with progress rows and links.
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { UploadCloud, Copy, XCircle, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useResumableUpload } from "@/lib/use-resumable-upload"
import { toast } from "sonner"
import { DriveSummary, StoragePool } from "@/lib/types"
import { api } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import { AutoUploadPanel } from "@/components/upload/AutoUploadPanel"
import { CustomFolderPicker, PoolFreeSpace, UploadModePicker, type UploadChoice } from "@/components/upload/UploadModePicker"
import { copyText } from "@/components/upload/UploadRow"
import { UploadList } from "@/components/upload/UploadList"
import { customFolderKeys } from "@/components/custom-folders/keys"
import { STORAGE_POOL_KEY } from "@/components/upload/keys"

// Matches the server's 60 s quota cache: a prefetched pool is not refetched straight after hydration.
const POOL_STALE_MS = 60_000

function defaultChoice(pool: StoragePool): UploadChoice {
  // Automatic placement only helps with 2+ pool Drives.
  return pool.drives.length >= 2 ? "whole" : "manual"
}

function fetchDrives(): Promise<DriveSummary[]> {
  return api.get<DriveSummary[]>(API.drives)
}

export function UploadClient() {
  const [selectedDriveId, setSelectedDriveId] = React.useState<string | undefined>()
  const [isDragging, setIsDragging] = React.useState(false)
  const qc = useQueryClient()
  // With a server-prefetched pool the default is known on the first render (no loading flicker).
  const [choice, setChoice] = React.useState<UploadChoice | null>(() => {
    const prefetched = qc.getQueryData<StoragePool>(STORAGE_POOL_KEY)
    return prefetched ? defaultChoice(prefetched) : null
  })
  const [customFolderId, setCustomFolderId] = React.useState<string | undefined>()

  const { data: allDrives = [] } = useQuery({
    queryKey: ['drives'],
    queryFn: fetchDrives,
  })
  const { data: pool, isError: isPoolError, refetch: refetchPool } = useQuery({
    queryKey: STORAGE_POOL_KEY,
    queryFn: () => api.get<StoragePool>(API.storagePool),
    staleTime: POOL_STALE_MS,
  })
  // Only Drives the server says you can edit; uploading elsewhere would fail with 403.
  const drives = React.useMemo(() => allDrives.filter((d) => d.canEdit), [allDrives])
  // Without a prefetch the default is fixed once, when the pool first loads, so a later refetch never flips the screen.
  React.useEffect(() => {
    if (choice !== null) return
    if (pool) setChoice(defaultChoice(pool))
    else if (isPoolError) setChoice("manual")
  }, [choice, pool, isPoolError])
  const mode = choice

  React.useEffect(() => {
    if (drives.length > 0 && !selectedDriveId) {
      setSelectedDriveId(drives[0].id)
    }
  }, [drives, selectedDriveId])

  const { uploads, addUploads, addPlannedUploads, updateTitle, retryUpload, cancelUpload, cancelAll } = useResumableUpload(selectedDriveId || "")

  // New files must appear in the Explorer, Home, Gallery and custom folders without waiting for the cache to expire.
  const doneCount = uploads.filter((u) => u.status === 'success').length
  const isBusy = uploads.some((u) => u.status === 'pending' || u.status === 'uploading')
  const refreshedAt = React.useRef(0)
  // Once per batch (when the queue empties), not once per file: a 2,000-file project would refetch 2,000 times.
  React.useEffect(() => {
    // Deleting a finished row lowers doneCount; follow it down so the next finished batch still refreshes.
    refreshedAt.current = Math.min(refreshedAt.current, doneCount)
    if (isBusy || doneCount <= refreshedAt.current) return
    refreshedAt.current = doneCount
    for (const key of [['items'], ['dashboard'], ['gallery'], ['links'], ['drives'], customFolderKeys.all, STORAGE_POOL_KEY]) void qc.invalidateQueries({ queryKey: key })
  }, [isBusy, doneCount, qc])

  const unfinished = uploads.filter((u) => u.status !== 'success')
  const totalSize = uploads.reduce((sum, u) => sum + u.file.size, 0)
  const sentSize = uploads.reduce((sum, u) => sum + (u.file.size * u.progress) / 100, 0)
  const overall = totalSize > 0 ? Math.round((sentSize / totalSize) * 100) : 0

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    if (!selectedDriveId) {
      toast.error(MSG.uploadPickDriveFirst)
      return
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addUploads(Array.from(e.dataTransfer.files))
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedDriveId) {
      toast.error(MSG.uploadPickDriveFirst)
      return
    }
    if (e.target.files && e.target.files.length > 0) {
      addUploads(Array.from(e.target.files))
    }
    e.target.value = "" // lets the same file be picked again
  }

  const copyAllImageLinks = async () => {
    const links = uploads.map(u => u.imageLink).filter((l): l is string => Boolean(l))
    if (links.length === 0) {
      toast.error(MSG.uploadNoImageLinks)
      return
    }
    await copyText(links.join('\n'), MSG.uploadImageLinksCopied(links.length))
  }

  return (
    <div className="p-6 max-w-6xl mx-auto flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">{MSG.uploadPageTitle}</h1>
        {mode === "manual" && (
          <div className="flex items-center gap-4">
            <span className="text-sm font-medium">{MSG.uploadDestination}</span>
            <Select value={selectedDriveId} onValueChange={(val: string | null) => { if (val) setSelectedDriveId(val) }}>
              <SelectTrigger className="w-[200px]" aria-label={MSG.uploadDestinationLabel}>
                <SelectValue placeholder={MSG.uploadSelectDrive} />
              </SelectTrigger>
              <SelectContent>
                {drives.map(drive => (
                  <SelectItem key={drive.id} value={drive.id}>{drive.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {mode === null ? (
        <p role="status" className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {MSG.uploadLoadingChoices}
        </p>
      ) : (
        <UploadModePicker value={mode} onChange={setChoice} />
      )}
      {(mode === "whole" || mode === "spread") && <PoolFreeSpace pool={pool} />}
      {mode === "spread" && <CustomFolderPicker value={customFolderId} onChange={setCustomFolderId} />}

      {mode === null ? null : mode === "manual" ? (
        <div
          className={`border-2 border-dashed rounded-xl p-12 text-center transition-colors ${
            isDragging ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-muted'
          }`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
          onDragLeave={(e) => { e.preventDefault(); setIsDragging(false) }}
          onDrop={handleDrop}
        >
          <UploadCloud className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold mb-2">{MSG.uploadDropManual}</h2>
          <p className="text-sm text-muted-foreground mb-4">{MSG.uploadDropManualHint}</p>
          <label>
            <Button variant="outline" className="cursor-pointer" asChild>
              <span>{MSG.uploadSelectFiles}</span>
            </Button>
            <input type="file" multiple className="hidden" onChange={handleFileSelect} />
          </label>
        </div>
      ) : (
        <AutoUploadPanel
          mode={mode}
          customFolderId={mode === "spread" ? customFolderId : undefined}
          onStart={addPlannedUploads}
          onRefused={() => void refetchPool()}
        />
      )}

      {uploads.length > 0 && (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border bg-muted">
            <h2 className="font-semibold">{MSG.uploadListTitle(uploads.length)}</h2>
            {unfinished.length > 0 && (
              <div className="flex min-w-40 flex-1 items-center gap-2 text-xs text-muted-foreground">
                <Progress value={overall} className="h-1.5" aria-label={MSG.uploadOverall(overall)} />
                <span className="shrink-0" aria-hidden>{MSG.uploadOverall(overall)}</span>
                {/* Screen readers hear 10 % steps, not every chunk. */}
                <span className="sr-only" aria-live="polite">{MSG.uploadOverall(Math.floor(overall / 10) * 10)}</span>
              </div>
            )}
            <div className="flex gap-2">
              {unfinished.length > 0 && (
                <Button variant="ghost" size="sm" onClick={cancelAll}>
                  <XCircle className="h-4 w-4 mr-2" aria-hidden /> {MSG.uploadCancelAll}
                </Button>
              )}
              <Button variant="secondary" size="sm" onClick={copyAllImageLinks}>
                <Copy className="h-4 w-4 mr-2" /> {MSG.uploadCopyImageLinks}
              </Button>
            </div>
          </div>
          <UploadList uploads={uploads} onUpdateTitle={updateTitle} onRetry={retryUpload} onCancel={cancelUpload} />
        </div>
      )}
    </div>
  )
}
