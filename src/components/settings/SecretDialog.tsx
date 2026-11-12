"use client"
// Purpose: shows a new API key or webhook secret exactly once, with Copy and a clear "shown once" warning.
import * as React from "react"
import { AlertTriangle, Copy } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

type Props = { title: string; secret: string | null; warning: string; onClose: () => void }

export function SecretDialog({ title, secret, warning, onClose }: Props) {
  const [copied, setCopied] = React.useState(false)
  const copy = async () => {
    if (!secret) return
    try {
      await navigator.clipboard.writeText(secret)
      setCopied(true)
      toast.success("Copied")
    } catch {
      toast.error("Couldn't copy. Select the text and copy it yourself.")
    }
  }
  return (
    <Dialog open={secret !== null} onOpenChange={(open) => { if (!open) { setCopied(false); onClose() } }}>
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="flex items-start gap-2 text-warning">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {warning}
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <input readOnly value={secret ?? ""} aria-label="Secret" className="min-w-0 flex-1 rounded-md border border-border bg-muted px-2 py-1.5 font-mono text-sm" onFocus={(e) => e.currentTarget.select()} />
          <Button onClick={() => void copy()}><Copy aria-hidden /> {copied ? "Copied" : "Copy"}</Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { setCopied(false); onClose() }}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
