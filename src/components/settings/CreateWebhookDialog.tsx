"use client"
// Purpose: Add webhook dialog — HTTPS URL, events and one folder; the signing secret comes back once.
import * as React from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import type { WebhookCreated, WebhookEvent } from "@/lib/types"
import { FolderPicker, type PickedFolder } from "./FolderPicker"

export const WEBHOOK_EVENTS: WebhookEvent[] = ["file.created", "file.updated", "file.deleted"]

type Props = { open: boolean; onOpenChange: (open: boolean) => void; onCreated: (created: WebhookCreated) => void }

export function CreateWebhookDialog({ open, onOpenChange, onCreated }: Props) {
  const [url, setUrl] = React.useState("")
  const [events, setEvents] = React.useState<WebhookEvent[]>(WEBHOOK_EVENTS)
  const [folder, setFolder] = React.useState<PickedFolder[]>([])
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)

  const reset = () => { setUrl(""); setEvents(WEBHOOK_EVENTS); setFolder([]); setError(null) }
  const toggle = (e: WebhookEvent) => setEvents(events.includes(e) ? events.filter((x) => x !== e) : [...events, e])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!url.trim().startsWith("https://")) return setError("The URL must start with https://")
    if (events.length === 0) return setError("Choose at least one event.")
    if (folder.length === 0) return setError("Choose the folder to watch.")
    setSaving(true)
    setError(null)
    try {
      const created = await api.post<WebhookCreated>(API.webhooks, { url: url.trim(), events, folderId: folder[0].id })
      reset()
      onCreated(created)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Add webhook</DialogTitle>
            <DialogDescription>Open Drive sends a signed POST to this URL when files in the folder change.</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1 text-sm">
            URL
            <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hooks/open-drive" />
          </label>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1">Events</legend>
            {WEBHOOK_EVENTS.map((ev) => (
              <label key={ev} className="flex items-center gap-2"><input type="checkbox" checked={events.includes(ev)} onChange={() => toggle(ev)} /> <code className="font-mono text-xs">{ev}</code></label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1 text-sm">
            <span>Folder</span>
            <FolderPicker value={folder} onChange={setFolder} single />
          </div>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Adding…" : "Add webhook"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
