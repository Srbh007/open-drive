"use client"
// Purpose: the small custom-folder dialogs (OD-137 D1): name one (new / rename) and confirm removal (files stay in their Drives).
import * as React from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { errorMessage } from "@/lib/api-client"
import { MSG } from "@/lib/messages"

type NameProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  initialName?: string
  submitLabel: string
  onSubmit: (name: string) => Promise<unknown>
}

/** New or rename: one name field; the server checks the name (same rules as file names) and its message is shown. */
export function CustomFolderNameDialog({ open, onOpenChange, title, initialName = "", submitLabel, onSubmit }: NameProps) {
  const [name, setName] = React.useState(initialName)
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  React.useEffect(() => {
    if (open) {
      setName(initialName)
      setError(null)
    }
  }, [open, initialName])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit(trimmed)
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{MSG.customFolderHint}</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1 text-sm">
            {MSG.customFolderName}
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoFocus />
          </label>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{MSG.cancel}</Button>
            <Button type="submit" disabled={saving || !name.trim()}>{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type RemoveProps = { open: boolean; onOpenChange: (open: boolean) => void; name: string; onConfirm: () => Promise<unknown> }

export function RemoveCustomFolderDialog({ open, onOpenChange, name, onConfirm }: RemoveProps) {
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => { if (open) setError(null) }, [open])
  const confirm = async () => {
    setBusy(true)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card">
        <DialogHeader>
          <DialogTitle>{MSG.customFolderRemove}</DialogTitle>
          <DialogDescription>{MSG.customFolderRemoveConfirm(name)}</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{MSG.cancel}</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void confirm()}>{MSG.customFolderRemove}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
