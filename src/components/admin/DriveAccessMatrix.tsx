"use client"
// Purpose: per-user Drive access grid (Can see / Can edit) for admins.
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Checkbox } from "@/components/ui/checkbox"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"

type DriveAccess = {
  driveAccountId: string
  label: string
  email: string
  canSee: boolean
  canEdit: boolean
}

export function DriveAccessMatrix({ userId }: { userId: string | null }) {
  const qc = useQueryClient()
  // Server data is cached per user; unsaved edits are tagged with the user they belong to, so switching
  // users can never save one person's grid onto another (frontend review finding 2).
  const query = useQuery({
    queryKey: ["drive-access", userId],
    enabled: Boolean(userId),
    queryFn: () => api.get<DriveAccess[]>(API.adminUserDriveAccess(userId ?? "")),
  })
  const [draft, setDraft] = useState<{ userId: string; rows: DriveAccess[] } | null>(null)
  const [saving, setSaving] = useState(false)

  if (!userId) return <div className="text-muted-foreground mt-4">Select a user to manage Drive access.</div>

  const access = draft?.userId === userId ? draft.rows : (query.data ?? [])
  const loading = query.isLoading
  const setAccess = (update: (rows: DriveAccess[]) => DriveAccess[]) => setDraft({ userId, rows: update(access) })

  const toggleSee = (driveId: string) => {
    setAccess(prev => prev.map(d => {
      if (d.driveAccountId === driveId) {
        const newSee = !d.canSee
        return { ...d, canSee: newSee, canEdit: newSee ? d.canEdit : false }
      }
      return d
    }))
  }

  const toggleEdit = (driveId: string) => {
    setAccess(prev => prev.map(d => {
      if (d.driveAccountId === driveId) {
        const newEdit = !d.canEdit
        return { ...d, canEdit: newEdit, canSee: newEdit ? true : d.canSee }
      }
      return d
    }))
  }

  const selectAll = () => setAccess(prev => prev.map(d => ({ ...d, canSee: true, canEdit: true })))
  const clearAll = () => setAccess(prev => prev.map(d => ({ ...d, canSee: false, canEdit: false })))

  const save = async () => {
    const target = userId
    const rows = access
    setSaving(true)
    try {
      const saved = await api.put<DriveAccess[]>(API.adminUserDriveAccess(target), rows.map(a => ({ driveAccountId: a.driveAccountId, canSee: a.canSee, canEdit: a.canEdit })))
      qc.setQueryData(["drive-access", target], saved)
      setDraft(null)
      toast.success("Drive access saved")
    } catch (err) {
      toast.error("Failed to save", { description: errorMessage(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-4">
      <div className="flex gap-2 mb-4 justify-end">
        <Button variant="outline" size="sm" onClick={selectAll}>Select all</Button>
        <Button variant="outline" size="sm" onClick={clearAll}>Clear</Button>
        <Button size="sm" onClick={save} disabled={saving || loading || !query.data}>{saving ? 'Saving...' : 'Save'}</Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Drive</TableHead>
            <TableHead>Can see</TableHead>
            <TableHead>Can edit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            <TableRow>
              <TableCell colSpan={3} className="text-center text-muted-foreground">Loading access list...</TableCell>
            </TableRow>
          ) : access.length === 0 ? (
            <TableRow>
              <TableCell colSpan={3} className="text-center text-muted-foreground">No drives available</TableCell>
            </TableRow>
          ) : (
            access.map(d => (
              <TableRow key={d.driveAccountId}>
                <TableCell>
                  <div className="font-medium">{d.label}</div>
                  <div className="text-xs text-muted-foreground">{d.email}</div>
                </TableCell>
                <TableCell>
                  <Checkbox checked={d.canSee} onCheckedChange={() => toggleSee(d.driveAccountId)} />
                </TableCell>
                <TableCell>
                  <Checkbox checked={d.canEdit} onCheckedChange={() => toggleEdit(d.driveAccountId)} />
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}
