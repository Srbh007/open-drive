"use client"
// Purpose: one row of the upload list — preview, editable title, progress, destination Drive, link and delete actions.
import * as React from "react"
import { UploadCloud, Link2, Image as ImageIcon, Trash2, XCircle, CheckCircle2, RotateCcw, FileDown } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Input } from "@/components/ui/input"
import type { UploadState } from "@/lib/use-resumable-upload"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { RAW_LINK_COPIED } from "@/lib/share-link"
import { MSG } from "@/lib/messages"

/** Clipboard writes can be refused (permissions, insecure context); report instead of throwing. */
export async function copyText(text: string, success: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(success)
  } catch {
    toast.error(MSG.uploadCopyFailed)
  }
}

type RowProps = {
  upload: UploadState
  /** Handlers take the row id so the parent can pass the hook's stable callbacks and memo holds. */
  onUpdateTitle: (id: string, title: string) => void
  onRetry: (id: string) => void
  onCancel: (id: string) => void
}

/** Memoised: progress updates re-render only the row whose upload object changed. */
export const UploadRow = React.memo(function UploadRow({ upload, onUpdateTitle, onRetry, onCancel }: RowProps) {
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

  const copyRawLink = async (url: string) => {
    await copyText(url, RAW_LINK_COPIED)
  }

  const handleDelete = async () => {
    if (!confirm(MSG.uploadDeleteConfirm(localTitle))) return
    if (upload.status === 'success' && upload.fileId) {
      try {
        await api.del<unknown>(API.file(upload.fileId))
        toast.success(MSG.uploadFileDeleted)
      } catch (err) {
        toast.error(errorMessage(err))
      }
    }
    onCancel(upload.id)
  }

  return (
    <div className="flex items-center gap-4 p-4 hover:bg-muted/50">
      <div className="w-12 h-12 flex-shrink-0 bg-muted rounded-md flex items-center justify-center overflow-hidden">
        {isImage && previewUrl ? (
          <img src={previewUrl} alt={upload.file.name} className="w-full h-full object-cover" />
        ) : (
          <UploadCloud className="h-6 w-6 text-muted-foreground" />
        )}
      </div>
      
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <Input 
          value={localTitle} 
          aria-label={MSG.uploadTitleLabel(upload.file.name)}
          onChange={e => setLocalTitle(e.target.value)} 
          onBlur={async () => {
            onUpdateTitle(upload.id, localTitle)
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
          {upload.destination && <span className="rounded-sm bg-muted px-2 py-0.5">{MSG.uploadGoesTo(upload.destination)}</span>}
          {upload.status === 'uploading' && (
            <div className="flex-1 flex items-center gap-2">
              <Progress value={upload.progress} className="h-1.5" aria-label={MSG.uploadFileProgress(upload.file.name)} />
              <span>{Math.round(upload.progress)}%</span>
            </div>
          )}
          {upload.status === 'error' && <span className="text-danger flex items-center gap-1"><XCircle className="h-3 w-3"/> {upload.error}</span>}
          {upload.status === 'success' && <span className="text-success flex items-center gap-1"><CheckCircle2 className="h-3 w-3"/> {MSG.uploadRowDone}</span>}
        </div>
      </div>

      <div className="flex items-center gap-1">
        {upload.status === 'error' && (
          <Button variant="ghost" size="icon" onClick={() => onRetry(upload.id)} title={MSG.uploadRetry} aria-label={MSG.uploadRetry}>
            <RotateCcw className="h-4 w-4" />
          </Button>
        )}
        
        <Button 
          variant="ghost" 
          size="icon" 
          disabled={!upload.link} 
          onClick={() => upload.link && copyText(upload.link, MSG.uploadLinkCopied)}
          title={MSG.uploadCopyLink} aria-label={MSG.uploadCopyLink}
        >
          <Link2 className="h-4 w-4" />
        </Button>
        
        {upload.file.type.startsWith('image/') && (
          <Button 
            variant="ghost" 
            size="icon" 
            disabled={!upload.imageLink} 
            onClick={() => upload.imageLink && copyText(upload.imageLink, MSG.uploadImageLinkCopied)}
            title={MSG.uploadCopyImageLink} aria-label={MSG.uploadCopyImageLink}
          >
            <ImageIcon className="h-4 w-4" />
          </Button>
        )}
        
        <Button
          variant="ghost"
          size="icon"
          disabled={!upload.rawLink}
          onClick={() => upload.rawLink && copyRawLink(upload.rawLink)}
          title={MSG.uploadCopyRawLink} aria-label={MSG.uploadCopyRawLink}
        >
          <FileDown className="h-4 w-4" />
        </Button>
        
        <Button variant="ghost" size="icon" onClick={handleDelete} className="text-danger hover:text-danger hover:bg-danger/10" title={MSG.uploadDelete} aria-label={MSG.uploadDelete}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
})
