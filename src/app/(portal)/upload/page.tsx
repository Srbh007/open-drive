"use client"
// Purpose: bulk upload page — drop zone, Drive picker (Drives you can edit), progress rows with links.
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { UploadCloud, Link2, Image as ImageIcon, Trash2, XCircle, CheckCircle2, RotateCcw, Copy, FileDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useResumableUpload, UploadState } from "@/lib/use-resumable-upload"
import { toast } from "sonner"
import { DriveSummary } from "@/lib/types"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { RAW_LINK_COPIED } from "@/lib/share-link"
import { MSG } from "@/lib/messages"

function fetchDrives(): Promise<DriveSummary[]> {
  return api.get<DriveSummary[]>(API.drives)
}

/** Clipboard writes can be refused (permissions, insecure context); report instead of throwing. */
async function copyText(text: string, success: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(success)
  } catch {
    toast.error("Couldn't copy to the clipboard. Copy the link from the row instead.")
  }
}

export default function UploadPage() {
  const [selectedDriveId, setSelectedDriveId] = React.useState<string | undefined>()
  const [isDragging, setIsDragging] = React.useState(false)
  
  const { data: allDrives = [] } = useQuery({
    queryKey: ['drives'],
    queryFn: fetchDrives,
  })
  // Only Drives the server says you can edit; uploading elsewhere would fail with 403.
  const drives = React.useMemo(() => allDrives.filter((d) => d.canEdit), [allDrives])

  React.useEffect(() => {
    if (drives.length > 0 && !selectedDriveId) {
      setSelectedDriveId(drives[0].id)
    }
  }, [drives, selectedDriveId])

  const { uploads, addUploads, updateTitle, retryUpload, cancelUpload } = useResumableUpload(selectedDriveId || "")

  // New files must appear in the Explorer, Home and Gallery without waiting for the cache to expire.
  const qc = useQueryClient()
  const doneCount = uploads.filter((u) => u.status === 'success').length
  React.useEffect(() => {
    if (doneCount === 0) return
    for (const key of [['items'], ['dashboard'], ['gallery'], ['links'], ['drives']]) void qc.invalidateQueries({ queryKey: key })
  }, [doneCount, qc])

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    if (!selectedDriveId) {
      toast.error("Please select a drive first")
      return
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addUploads(Array.from(e.dataTransfer.files))
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!selectedDriveId) {
      toast.error("Please select a drive first")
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
      toast.error("No image links available")
      return
    }
    await copyText(links.join('\n'), `${links.length} image links copied to clipboard`)
  }

  return (
    <div className="p-6 max-w-6xl mx-auto flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Upload Files</h1>
        <div className="flex items-center gap-4">
          <span className="text-sm font-medium">Destination:</span>
          <Select value={selectedDriveId} onValueChange={(val: string | null) => { if (val) setSelectedDriveId(val) }}>
            <SelectTrigger className="w-[200px]" aria-label={MSG.uploadDestinationLabel}>
              <SelectValue placeholder="Select a Drive" />
            </SelectTrigger>
            <SelectContent>
              {drives.map(drive => (
                <SelectItem key={drive.id} value={drive.id}>{drive.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div
        className={`border-2 border-dashed rounded-xl p-12 text-center transition-colors ${
          isDragging ? 'border-primary bg-primary/10' : 'border-border bg-card hover:bg-muted'
        }`}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true) }}
        onDragLeave={(e) => { e.preventDefault(); setIsDragging(false) }}
        onDrop={handleDrop}
      >
        <UploadCloud className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
        <h2 className="text-lg font-semibold mb-2">Drop files here to upload</h2>
        <p className="text-sm text-muted-foreground mb-4">Or click to select files from your computer</p>
        <label>
          <Button variant="outline" className="cursor-pointer" asChild>
            <span>Select Files</span>
          </Button>
          <input type="file" multiple className="hidden" onChange={handleFileSelect} />
        </label>
      </div>

      {uploads.length > 0 && (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="flex items-center justify-between p-4 border-b border-border bg-muted">
            <h2 className="font-semibold">Uploads ({uploads.length})</h2>
            <Button variant="secondary" size="sm" onClick={copyAllImageLinks}>
              <Copy className="h-4 w-4 mr-2" /> Copy all image links
            </Button>
          </div>
          <div className="divide-y divide-border">
            {uploads.map((upload) => (
              <UploadRow 
                key={upload.id} 
                upload={upload} 
                onUpdateTitle={(title) => updateTitle(upload.id, title)}
                onRetry={() => retryUpload(upload.id)}
                onCancel={() => cancelUpload(upload.id)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function UploadRow({ 
  upload, 
  onUpdateTitle, 
  onRetry, 
  onCancel 
}: { 
  upload: UploadState
  onUpdateTitle: (title: string) => void
  onRetry: () => void
  onCancel: () => void 
}) {
  const [localTitle, setLocalTitle] = React.useState(upload.title)
  const isImage = upload.file.type.startsWith('image/')
  // One preview URL per file, released when the row unmounts (creating it during render leaks memory).
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!isImage) return
    const url = URL.createObjectURL(upload.file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [upload.file, isImage])

  const copyToClipboard = async (text: string, label: string) => {
    await copyText(text, `${label} copied`)
  }

  const copyRawLink = async (url: string) => {
    await copyText(url, RAW_LINK_COPIED)
  }

  const handleDelete = async () => {
    if (!confirm(`Are you sure you want to delete ${localTitle}?`)) return
    if (upload.status === 'success' && upload.fileId) {
      try {
        await api.del<unknown>(API.file(upload.fileId))
        toast.success("File deleted")
      } catch (err) {
        toast.error(errorMessage(err))
      }
    }
    onCancel()
  }

  return (
    <div className="flex items-center gap-4 p-4 hover:bg-muted/50">
      <div className="w-12 h-12 flex-shrink-0 bg-muted rounded-md flex items-center justify-center overflow-hidden">
        {isImage && previewUrl ? (
          <img src={previewUrl} alt="preview" className="w-full h-full object-cover" />
        ) : (
          <UploadCloud className="h-6 w-6 text-muted-foreground" />
        )}
      </div>
      
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <Input 
          value={localTitle} 
          onChange={e => setLocalTitle(e.target.value)} 
          onBlur={async () => {
            onUpdateTitle(localTitle)
            if (upload.status === 'success' && upload.fileId) {
               try {
                 await api.patch<unknown>(API.file(upload.fileId), { title: localTitle })
               } catch (err) {
                 toast.error(errorMessage(err))
               }
            }
          }}
          className="h-8 text-sm font-medium border-transparent hover:border-border focus:border-primary bg-transparent"
        />
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          <span>{(upload.file.size / 1024 / 1024).toFixed(2)} MB</span>
          {upload.status === 'uploading' && (
            <div className="flex-1 flex items-center gap-2">
              <Progress value={upload.progress} className="h-1.5" />
              <span>{Math.round(upload.progress)}%</span>
            </div>
          )}
          {upload.status === 'error' && <span className="text-danger flex items-center gap-1"><XCircle className="h-3 w-3"/> {upload.error}</span>}
          {upload.status === 'success' && <span className="text-success flex items-center gap-1"><CheckCircle2 className="h-3 w-3"/> Done</span>}
        </div>
      </div>

      <div className="flex items-center gap-1">
        {upload.status === 'error' && (
          <Button variant="ghost" size="icon" onClick={onRetry} title="Retry">
            <RotateCcw className="h-4 w-4" />
          </Button>
        )}
        
        <Button 
          variant="ghost" 
          size="icon" 
          disabled={!upload.link} 
          onClick={() => upload.link && copyToClipboard(upload.link, 'Link')}
          title="Copy Link"
        >
          <Link2 className="h-4 w-4" />
        </Button>
        
        {upload.file.type.startsWith('image/') && (
          <Button 
            variant="ghost" 
            size="icon" 
            disabled={!upload.imageLink} 
            onClick={() => upload.imageLink && copyToClipboard(upload.imageLink, 'Image link')}
            title="Copy Image Link"
          >
            <ImageIcon className="h-4 w-4" />
          </Button>
        )}
        
        <Button
          variant="ghost"
          size="icon"
          disabled={!upload.rawLink}
          onClick={() => upload.rawLink && copyRawLink(upload.rawLink)}
          title="Copy raw link"
        >
          <FileDown className="h-4 w-4" />
        </Button>
        
        <Button variant="ghost" size="icon" onClick={handleDelete} className="text-danger hover:text-danger hover:bg-danger/10" title="Delete">
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}
