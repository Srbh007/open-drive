"use client"
// Purpose: Settings → General — link defaults and connected Drives (admin), each Drive's free space and its
// "use for automatic uploads" switch (OD-137 D4).
import { useState, useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { SettingsFrame } from "@/components/settings/SettingsFrame"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PoolSwitch } from "@/components/custom-folders/PoolSwitch"
import { DriveSyncStatus } from "@/components/sync/DriveSyncStatus"
import { toast } from "sonner"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { driveColor } from "@/lib/drive-color"
import { formatBytes } from "@/lib/format"
import { MSG } from "@/lib/messages"
import { isOwnerRole, queryKeys, useDrives, useMe } from "@/components/explorer/use-explorer-data"
import { PasswordForm } from "@/components/settings/PasswordForm"
import type { AppSettings, DriveSummary } from "@/lib/types"

const DRIVE_CONNECT_TOASTS: Record<string, () => void> = {
  connected: () => toast.success("Drive connected"),
  cancelled: () => toast("Drive connection cancelled"),
  error: () => toast.error("Drive could not be connected. Try again."),
}

export default function SettingsPage() {
  const qc = useQueryClient()
  // The signed-in user and the Drive list come from the shell's cache (the portal layout loads both on the server),
  // so the password form and the Drive table are in the first HTML instead of waiting for two client fetches.
  const { data: me } = useMe()
  const { data: drives = [] } = useDrives()
  const isOwner = isOwnerRole(me?.role)
  const [linkDefault, setLinkDefault] = useState<"edit" | "view">("edit")
  const [linkExpiry, setLinkExpiry] = useState<string>("never")

  useEffect(() => {
    const drive = new URLSearchParams(window.location.search).get("drive")
    if (drive && drive in DRIVE_CONNECT_TOASTS) {
      DRIVE_CONNECT_TOASTS[drive]()
      const url = new URL(window.location.href)
      url.searchParams.delete("drive")
      window.history.replaceState(null, "", url.toString())
    }
  }, [])

  useEffect(() => {
    if (!isOwner) return
    api.get<AppSettings>(API.settings).then(applySettings, (err: unknown) => toast.error(MSG.settingsLoadFailed, { description: errorMessage(err) }))
  }, [isOwner])

  const disconnect = async (id: string) => {
    if (!confirm("Are you sure you want to disconnect this drive?")) return
    try {
      await api.del<unknown>(API.drive(id))
      toast.success("Drive disconnected")
      qc.setQueryData<DriveSummary[]>(queryKeys.drives, (prev) => prev?.filter((d) => d.id !== id))
      // The nav pane, This PC, Home and Upload read these; drop them so the Drive disappears everywhere.
      for (const key of [["drives"], ["dashboard"], ["gallery"], ["favorites"], ["links"]]) void qc.invalidateQueries({ queryKey: key })
    } catch (err) {
      toast.error("Failed to disconnect", { description: errorMessage(err) })
    }
  }

  /** Saves and shows what the server stored; on failure the controls snap back to the saved values. */
  const saveSettings = async (updates: Partial<AppSettings>) => {
    try {
      const saved = await api.patch<AppSettings>(API.settings, updates)
      toast.success("Settings updated")
      applySettings(saved)
    } catch (err) {
      toast.error("Failed to update settings", { description: errorMessage(err) })
      try {
        applySettings(await api.get<AppSettings>(API.settings))
      } catch {
        // Keep the current values; the error toast above already told the user what happened.
      }
    }
  }

  function applySettings(settings: AppSettings) {
    setLinkDefault(settings.copy_link_default)
    setLinkExpiry(settings.copy_link_expiry_days === null ? "never" : String(settings.copy_link_expiry_days))
  }

  return (
    <SettingsFrame title="Settings" need="user">

      {isOwner && (
      <div>
        <h2 className="text-lg font-semibold mb-3">Links</h2>
        <div className="flex flex-col gap-4 max-w-sm">
          <div className="flex flex-col gap-2">
            <label htmlFor="settings-link-default" className="text-sm font-medium">{MSG.copyLinkDefaultLabel}</label>
            <Select 
              value={linkDefault} 
              onValueChange={(val: string | null) => {
                 if (!val) return

                 const next = val as "edit" | "view" // the Select only offers "edit" and "view"
                 setLinkDefault(next)
                 saveSettings({ copy_link_default: next })
              }}
            >
              <SelectTrigger id="settings-link-default" aria-label={MSG.copyLinkDefaultLabel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="edit">Edit</SelectItem>
                <SelectItem value="view">View</SelectItem>
              </SelectContent>
            </Select>
          </div>
          
          <div className="flex flex-col gap-2">
            <label htmlFor="settings-link-expiry" className="text-sm font-medium">{MSG.editLinkExpiryLabel}</label>
            <Select 
              value={linkExpiry} 
              onValueChange={(val: string | null) => {
                 if (!val) return

                 setLinkExpiry(val)
                 const days = val === "never" ? null : parseInt(val, 10)
                 saveSettings({ copy_link_expiry_days: days })
              }}
            >
              <SelectTrigger id="settings-link-expiry" aria-label={MSG.editLinkExpiryLabel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="never">Never</SelectItem>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      )}

      {me && <PasswordForm hasPassword={Boolean(me.hasPassword)} />}

      {me && (
        <div className="mb-8">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Your Drives</h2>
            <form action={API.driveConnect} method="GET">
              <Button type="submit">{MSG.connectDrive}</Button>
            </form>
          </div>
          <div className="bg-card rounded-md border border-border overflow-hidden">
            <Table>
              <TableHeader className="bg-muted">
                <TableRow>
                  <TableHead>Label</TableHead>
                  <TableHead>Storage</TableHead>
                  <TableHead title={MSG.poolSwitchHint}>{MSG.poolSwitch}</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drives.map(drive => (
                  <TableRow key={drive.id}>
                    <TableCell className="flex items-center gap-2">
                      <div className="h-3 w-3 rounded-full" style={{ backgroundColor: driveColor(drive.color) }} />
                      {drive.label}
                    </TableCell>
                    <TableCell>
                      {drive.quotaTotal ? (
                        `${(drive.quotaUsed / 1e9).toFixed(1)} GB / ${(drive.quotaTotal / 1e9).toFixed(1)} GB`
                      ) : (
                        `${(drive.quotaUsed / 1e9).toFixed(1)} GB`
                      )}
                      {drive.quotaTotal !== null && (
                        <span className="block text-xs text-muted-foreground">{MSG.freeSpace(formatBytes(Math.max(0, drive.quotaTotal - drive.quotaUsed)))}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <PoolSwitch drive={drive} />
                    </TableCell>
                    <TableCell>
                      {drive.status === 'reconnect' ? (
                        <Badge variant="destructive">Reconnect</Badge>
                      ) : (
                        <DriveSyncStatus drive={drive} />
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <form className="inline" action={API.driveConnect} method="GET">
                        <Button variant="outline" size="sm" type="submit" className="mr-2">Reconnect</Button>
                      </form>
                      <Button variant="destructive" size="sm" onClick={() => disconnect(drive.id)}>Disconnect</Button>
                    </TableCell>
                  </TableRow>
                ))}
                {drives.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-muted-foreground py-4">{MSG.noDrivesConnected}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
    </SettingsFrame>
  )
}
