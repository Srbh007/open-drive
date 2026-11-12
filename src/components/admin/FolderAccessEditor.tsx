"use client"
// Purpose: Team → Access — give a member specific folders (can view / can edit), below the whole-Drive grid (prd F24).
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FolderPicker, type PickedFolder } from "@/components/settings/FolderPicker"
import { FolderIcon } from "@/components/explorer/icons/FileTypeIcon"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"

export type FolderGrant = { folderId: string; name: string; path: string; driveId: string; driveLabel: string; canEdit: boolean; trashed?: boolean }

export function FolderAccessEditor({ userId }: { userId: string | null }) {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ["folder-access", userId],
    enabled: Boolean(userId),
    queryFn: () => api.get<FolderGrant[]>(API.adminUserFolderAccess(userId ?? "")),
  })
  // Unsaved edits are tagged with their user, like the Drive grid, so switching members never mixes them.
  const [draft, setDraft] = useState<{ userId: string; rows: FolderGrant[] } | null>(null)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<PickedFolder[]>([])
  const [saving, setSaving] = useState(false)

  if (!userId) return null
  const rows = draft?.userId === userId ? draft.rows : (query.data ?? [])
  const dirty = draft?.userId === userId
  const update = (next: FolderGrant[]) => setDraft({ userId, rows: next })

  const addPicked = () => {
    const have = new Set(rows.map((r) => r.folderId))
    const added = picked
      .filter((p) => !have.has(p.id))
      .map((p) => ({ folderId: p.id, name: p.name, path: p.name, driveId: "", driveLabel: "New", canEdit: false }))
    update([...rows, ...added])
    setPicked([])
    setPicking(false)
  }

  const save = async () => {
    const target = userId
    setSaving(true)
    try {
      const saved = await api.put<FolderGrant[]>(API.adminUserFolderAccess(target), rows.map((r) => ({ folderId: r.folderId, canEdit: r.canEdit })))
      qc.setQueryData(["folder-access", target], saved)
      setDraft(null)
      toast.success("Folder access saved")
    } catch (err) {
      toast.error("Failed to save folder access", { description: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mt-8" aria-labelledby="folder-access-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="folder-access-title" className="font-semibold">Folder access</h3>
          <p className="text-sm text-muted-foreground">Share single folders. The member sees only these folders (and everything inside) in that Drive.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setPicking(true)}>Add folders…</Button>
          <Button size="sm" onClick={() => void save()} disabled={saving || query.isLoading || !dirty}>{saving ? "Saving…" : "Save"}</Button>
        </div>
      </div>

      {query.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading folder access…</p>
      ) : query.isError ? (
        <p className="text-sm text-danger">Couldn&apos;t load folder access. {errorMessage(query.error)}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-4 text-center text-sm text-muted-foreground">No folders shared with this member.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {rows.map((r) => (
            <li key={r.folderId} className="flex items-center gap-3 px-3 py-2">
              <FolderIcon className="h-5 w-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{r.name}{r.trashed ? " (in trash: grants nothing until restored)" : ""}</div>
                <div className="truncate text-xs text-muted-foreground">{r.driveLabel} · {r.path}</div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={r.canEdit} onCheckedChange={() => update(rows.map((x) => (x.folderId === r.folderId ? { ...x, canEdit: !x.canEdit } : x)))} aria-label={`Can edit ${r.name}`} />
                Can edit
              </label>
              <Button variant="ghost" size="icon" aria-label={`Remove access to ${r.name}`} onClick={() => update(rows.filter((x) => x.folderId !== r.folderId))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={picking} onOpenChange={(open) => { setPicking(open); if (!open) setPicked([]) }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Share folders with this member</DialogTitle>
          </DialogHeader>
          <FolderPicker value={picked} onChange={setPicked} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPicking(false)}>Cancel</Button>
            <Button onClick={addPicked} disabled={picked.length === 0}>Add {picked.length || ""}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
