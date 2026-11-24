"use client"
// Purpose: /team — approve, suspend, set roles, reset forgotten passwords (D4) and open Drive/folder access per member.

import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { isOwnerRole, useMe } from "@/components/explorer/use-explorer-data"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { toast } from "sonner"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import dynamic from "next/dynamic"

// Loaded only when the Access tab opens: keeps the access matrix and folder picker out of /team's first load (performance.md).
const DriveAccessMatrix = dynamic(() => import("./DriveAccessMatrix").then((m) => m.DriveAccessMatrix), { ssr: false })
const FolderAccessEditor = dynamic(() => import("./FolderAccessEditor").then((m) => m.FolderAccessEditor), { ssr: false })

// No look-alike characters (0/O, 1/l/I), so the person can type it from a message without mistakes.
const TEMP_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789"
const TEMP_LENGTH = 16

/** A strong temporary password made in the browser; it is sent once to the server and shown once to the admin. */
function tempPassword(): string {
  const out: string[] = []
  const buf = new Uint8Array(64)
  // Rejection sampling: bytes above the last full multiple of the alphabet size are skipped, so every character is equally likely.
  const limit = 256 - (256 % TEMP_ALPHABET.length)
  while (out.length < TEMP_LENGTH) {
    crypto.getRandomValues(buf)
    for (const b of buf) if (b < limit && out.length < TEMP_LENGTH) out.push(TEMP_ALPHABET[b % TEMP_ALPHABET.length])
  }
  return out.join("")
}

type User = {
  id: string
  name: string | null
  email: string
  image: string | null
  status: "pending" | "approved" | "suspended"
  role: "user" | "admin" | "owner"
  createdAt: string
  teams: { id: string; name: string }[]
}

export function TeamTable() {
  const qc = useQueryClient()
  const { data: me } = useMe()
  const isOwner = isOwnerRole(me?.role)
  const [selectedUser, setSelectedUser] = useState<string | null>(null)
  const [resetting, setResetting] = useState<string | null>(null)
  const [issued, setIssued] = useState<{ who: string; password: string } | null>(null)
  const usersQuery = useQuery({ queryKey: ["admin-users"], queryFn: () => api.get<User[]>(API.adminUsers), staleTime: 30_000 })
  const users = usersQuery.data ?? []
  const loading = usersQuery.isLoading

  async function updateUser(id: string, updates: Partial<Pick<User, "status" | "role">>) {
    try {
      const updated = await api.patch<User>(API.adminUser(id), updates)
      qc.setQueryData<User[]>(["admin-users"], prev => prev?.map(u => (u.id === id ? { ...u, ...updated } : u)))
      toast.success("User updated")
    } catch (err) {
      toast.error("Error", { description: errorMessage(err) })
    }
  }

  async function resetPassword(user: User) {
    const who = user.name ?? user.email
    if (!confirm(user.role === "admin" ? MSG.confirmResetAdminPassword(who) : MSG.confirmResetPassword(who))) return
    const password = tempPassword()
    setResetting(user.id)
    try {
      await api.put<{ reset: true }>(API.adminUserPassword(user.id), { newPassword: password })
      setIssued({ who, password })
      void qc.invalidateQueries({ queryKey: ["admin-users"] })
    } catch (err) {
      toast.error(MSG.passwordResetFailed, { description: errorMessage(err) })
    } finally {
      setResetting(null)
    }
  }

  async function copyIssued() {
    if (!issued) return
    try {
      await navigator.clipboard.writeText(issued.password)
      toast.success(MSG.passwordResetCopied)
    } catch (err) {
      toast.error(MSG.passwordCopyFailed, { description: errorMessage(err) })
    }
  }

  const pendingUsers = users.filter(u => u.status === "pending")
  const members = users.filter(u => u.status !== "pending")

  // Same min height as the /team page placeholder. Only while loading: the table is the last thing on the page, so
  // its real height moves nothing, and an empty tab must not keep a tall blank box.
  if (loading) return <div className="min-h-80 w-full animate-pulse rounded-md bg-muted" aria-busy="true"><span className="sr-only">{MSG.loading}</span></div>
  if (usersQuery.isError) return <p role="alert" className="text-sm text-danger">{errorMessage(usersQuery.error)}</p>

  return (
    <>
    <Tabs defaultValue="members" className="w-full">
      <TabsList>
        <TabsTrigger value="members">Members</TabsTrigger>
        <TabsTrigger value="pending">
          Pending {pendingUsers.length > 0 && <Badge variant="secondary" className="ml-2">{pendingUsers.length}</Badge>}
        </TabsTrigger>
        <TabsTrigger value="access">Drive access</TabsTrigger>
      </TabsList>

      <TabsContent value="members">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Teams</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map(user => (
              <TableRow key={user.id}>
                <TableCell className="flex items-center gap-3">
                  <Avatar className="h-8 w-8">
                    <AvatarImage src={user.image || ""} />
                    <AvatarFallback>{user.name?.charAt(0) || "U"}</AvatarFallback>
                  </Avatar>
                  <div>
                    <div className="font-medium">{user.name ?? user.email}</div>
                    <div className="text-xs text-muted-foreground">{user.email}</div>
                  </div>
                </TableCell>
                <TableCell>
                  {user.role === "owner" ? (
                    <Badge variant="outline">Owner</Badge>
                  ) : !isOwner ? (
                    <Badge variant="outline">{user.role === "admin" ? "Admin" : "User"}</Badge>
                  ) : (
                    <Select
                      value={user.role /* controlled: a failed PATCH leaves the saved role on screen */}
                      onValueChange={(val) => {
                        // the Select only offers user/admin
                        updateUser(user.id, { role: val as User["role"] })
                      }}
                    >
                      <SelectTrigger className="w-32 h-8" aria-label={MSG.memberRoleLabel(user.name ?? user.email)}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="user">User</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{user.teams.map(t => t.name).join(", ") || "-"}</TableCell>
                <TableCell>
                  {user.status === "suspended" ? (
                    <Badge variant="destructive">Suspended</Badge>
                  ) : (
                    <Badge variant="secondary">Active</Badge>
                  )}
                </TableCell>
                <TableCell className="text-right space-x-2">
                  {/* Owner: anyone but the owner. Admin: only rows in a team they lead (their list shows only those
                      teams). The server applies the full rule either way. */}
                  {user.role !== "owner" && user.id !== me?.id && (isOwner || user.teams.length > 0) && (
                    <Button variant="outline" size="sm" disabled={resetting === user.id} aria-label={MSG.passwordResetLabel(user.name ?? user.email)} onClick={() => void resetPassword(user)}>
                      {MSG.passwordReset}
                    </Button>
                  )}
                  {user.role !== "owner" && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => updateUser(user.id, { status: user.status === "suspended" ? "approved" : "suspended" })}
                    >
                      {user.status === "suspended" ? "Unsuspend" : "Suspend"}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {members.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="text-center">No members found</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TabsContent>

      <TabsContent value="pending">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Requested</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pendingUsers.map(user => (
              <TableRow key={user.id}>
                <TableCell className="flex items-center gap-3">
                  <Avatar className="h-8 w-8">
                    <AvatarImage src={user.image || ""} />
                    <AvatarFallback>{user.name?.charAt(0) || "U"}</AvatarFallback>
                  </Avatar>
                  <div>
                    <div className="font-medium">{user.name ?? user.email}</div>
                    <div className="text-xs text-muted-foreground">{user.email}</div>
                  </div>
                </TableCell>
                <TableCell>
                  <span className="text-sm text-muted-foreground">
                    {new Date(user.createdAt).toLocaleDateString()}
                  </span>
                </TableCell>
                <TableCell className="text-right space-x-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => updateUser(user.id, { status: "suspended" })} // Deny = suspend for now
                  >
                    Deny
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => updateUser(user.id, { status: "approved" })}
                  >
                    Approve
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {pendingUsers.length === 0 && (
              <TableRow>
                <TableCell colSpan={3} className="text-center">No pending requests</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TabsContent>

      <TabsContent value="access" className="flex gap-6 mt-4">
        <div className="w-1/3 border-r border-border pr-4">
          <h3 className="font-semibold mb-2">Members</h3>
          <div className="flex flex-col gap-2">
            {members.map(user => (
              <Button
                key={user.id}
                variant={selectedUser === user.id ? "default" : "ghost"}
                className="justify-start w-full text-left"
                onClick={() => setSelectedUser(user.id)}
              >
                {user.name ?? user.email}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex-1">
          <DriveAccessMatrix userId={selectedUser} />
          <FolderAccessEditor userId={selectedUser} />
        </div>
      </TabsContent>
    </Tabs>
    {/* Shown once: the password is kept only in this dialog's state and dropped when it closes. */}
    <Dialog open={issued !== null} onOpenChange={(o) => { if (!o) setIssued(null) }}>
      {/* A stray click outside or Escape must not lose a password that is shown only once: close with the buttons. */}
      <DialogContent className="bg-card" onInteractOutside={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{issued ? MSG.passwordResetTitle(issued.who) : MSG.passwordReset}</DialogTitle>
          <DialogDescription>{MSG.passwordResetNote}</DialogDescription>
        </DialogHeader>
        <code className="block select-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-base break-all">{issued?.password}</code>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setIssued(null)}>{MSG.close}</Button>
          <Button type="button" onClick={() => void copyIssued()}>{MSG.copy}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  )
}
