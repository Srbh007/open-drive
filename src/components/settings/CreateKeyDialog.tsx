"use client"
// Purpose: Create API key dialog — name, scopes, folders, expiry; the server validates and returns the secret once.
import * as React from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import type { ApiKeyCreated, ApiKeyScope } from "@/lib/types"
import { FolderPicker, type PickedFolder } from "./FolderPicker"

export const KEY_SCOPES: { id: ApiKeyScope; label: string }[] = [
  { id: "files:read", label: "Read files and folders" },
  { id: "files:write", label: "Upload files" },
  { id: "links:create", label: "Create download links" },
  { id: "webhooks:manage", label: "Manage webhooks" },
]
const DEFAULT_EXPIRY_DAYS = "90"

type Props = { open: boolean; onOpenChange: (open: boolean) => void; onCreated: (created: ApiKeyCreated) => void }

export function CreateKeyDialog({ open, onOpenChange, onCreated }: Props) {
  const [name, setName] = React.useState("")
  const [scopes, setScopes] = React.useState<ApiKeyScope[]>(["files:read"])
  const [folders, setFolders] = React.useState<PickedFolder[]>([])
  const [days, setDays] = React.useState(DEFAULT_EXPIRY_DAYS)
  const [never, setNever] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)

  const reset = () => {
    setName(""); setScopes(["files:read"]); setFolders([]); setDays(DEFAULT_EXPIRY_DAYS); setNever(false); setError(null)
  }
  const toggleScope = (id: ApiKeyScope) => setScopes(scopes.includes(id) ? scopes.filter((s) => s !== id) : [...scopes, id])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return setError("Enter a name for the key.")
    if (scopes.length === 0) return setError("Choose at least one scope.")
    if (folders.length === 0) return setError("Choose at least one folder the key can reach.")
    setSaving(true)
    setError(null)
    try {
      const created = await api.post<ApiKeyCreated>(API.apiKeys, {
        name: name.trim(),
        scopes,
        folderIds: folders.map((f) => f.id),
        expiresInDays: never ? null : Number(days),
      })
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
            <DialogTitle>Create API key</DialogTitle>
            <DialogDescription>The key can only reach the folders you choose, with the scopes you tick.</DialogDescription>
          </DialogHeader>
          <label className="flex flex-col gap-1 text-sm">
            Name
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="EG Automation" />
          </label>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1">Scopes</legend>
            {KEY_SCOPES.map((s) => (
              <label key={s.id} className="flex items-center gap-2">
                <input type="checkbox" checked={scopes.includes(s.id)} onChange={() => toggleScope(s.id)} />
                <code className="font-mono text-xs">{s.id}</code> <span className="text-muted-foreground">{s.label}</span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-1 text-sm">
            <span>Folders</span>
            <FolderPicker value={folders} onChange={setFolders} />
          </div>
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <label className="flex flex-col gap-1">
              Expires after (days)
              <Input type="number" min={1} max={365} value={days} disabled={never} onChange={(e) => setDays(e.target.value)} className="w-28" />
            </label>
            <label className="flex items-center gap-2 pb-2">
              <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} /> Never expires
            </label>
          </div>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}><Plus aria-hidden /> {saving ? "Creating…" : "Create key"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
