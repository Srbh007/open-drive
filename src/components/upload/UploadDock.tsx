"use client"
// Purpose: small bottom-right upload status on every portal page (OD-138 S3), so uploads started on /upload stay visible
// while the person moves around; collapsible, with overall progress, Cancel all and a link back to the full list.
import * as React from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ChevronDown, ChevronUp, CheckCircle2, UploadCloud, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { MSG } from "@/lib/messages"
import { useUploads } from "./UploadsProvider"

const UPLOAD_PATH = "/upload"
// A finished batch stays on screen briefly so the person sees it ended, then the dock gets out of the way.
const HIDE_AFTER_DONE_MS = 10_000

export function UploadDock() {
  const pathname = usePathname()
  const { uploads, activeCount, overall, cancelAll } = useUploads()
  const [isOpen, setIsOpen] = React.useState(true)
  const [isHidden, setIsHidden] = React.useState(false)
  const bodyId = React.useId()

  React.useEffect(() => {
    if (activeCount > 0) {
      setIsHidden(false)
      return
    }
    const timer = window.setTimeout(() => setIsHidden(true), HIDE_AFTER_DONE_MS)
    return () => window.clearTimeout(timer)
  }, [activeCount])

  // The Upload page already shows the full list and progress.
  if (uploads.length === 0 || isHidden || pathname === UPLOAD_PATH) return null
  const isDone = activeCount === 0
  const title = isDone ? MSG.uploadDockDone : MSG.uploadDockTitle(activeCount)

  return (
    <section aria-label={title} className="fixed bottom-8 right-4 z-30 w-72 rounded-lg border border-border bg-popover p-2 shadow-menu">
      <div className="flex items-center gap-2">
        {isDone ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden /> : <UploadCloud className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
        {!isDone && <span className="text-xs text-muted-foreground" aria-hidden>{overall}%</span>}
        <button
          type="button"
          className="od-toolbar-btn od-focus h-11 w-11 justify-center"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          aria-label={isOpen ? MSG.uploadDockHide : MSG.uploadDockShow}
          title={isOpen ? MSG.uploadDockHide : MSG.uploadDockShow}
          onClick={() => setIsOpen((v) => !v)}
        >
          {isOpen ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronUp className="h-4 w-4" aria-hidden />}
        </button>
      </div>
      {/* Screen readers hear 10 % steps and the finish, not every chunk. */}
      <span className="sr-only" aria-live="polite">{isDone ? MSG.uploadDockDone : MSG.uploadOverall(Math.floor(overall / 10) * 10)}</span>
      {isOpen && (
        <div id={bodyId} className="flex flex-col gap-2 px-1 pt-1">
          {!isDone && <Progress value={overall} className="h-1.5" aria-label={MSG.uploadOverall(overall)} />}
          <div className="flex items-center justify-between gap-2">
            <Link href={UPLOAD_PATH} className="od-focus flex min-h-11 items-center text-sm text-primary hover:underline">
              {MSG.uploadPageTitle}
            </Link>
            {!isDone && (
              <Button variant="ghost" size="sm" className="h-11" onClick={cancelAll}>
                <XCircle className="mr-2 h-4 w-4" aria-hidden /> {MSG.uploadCancelAll}
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
