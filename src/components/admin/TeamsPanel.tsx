"use client"
// Purpose: Team page → Teams. Owner creates/renames/deletes teams and picks each admin; an admin adds and removes members of the teams they lead.
import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { isOwnerRole, useMe } from "@/components/explorer/use-explorer-data"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import type { Team } from "@/lib/types"

type AdminUser = { id: string; name: string | null; email: string; role: "user" | "admin" | "owner"; status: "pending" | "approved" | "suspended" }

const SELECT_CLASS = "od-focus h-9 rounded-md border border-border bg-background px-2 text-sm"

function useTeamMutation<V>(fn: (v: V) => Promise<unknown>, success: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(success)
      void qc.invalidateQueries({ queryKey: ["teams"] })
      void qc.invalidateQueries({ queryKey: ["admin-users"] })
    },
    onError: (err) => toast.error("Error", { description: errorMessage(err) }),
  })
}

function AdminPicker({ value, admins, onChange }: { value: string; admins: AdminUser[]; onChange: (id: string) => void }) {
  return (
    <select aria-label={MSG.teamAdmin} className={SELECT_CLASS} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{MSG.teamAdmin}</option>
      {admins.map((a) => <option key={a.id} value={a.id}>{a.name ?? a.email}</option>)}
    </select>
  )
}

function CreateTeamForm({ admins }: { admins: AdminUser[] }) {
  const [name, setName] = useState("")
  const [adminId, setAdminId] = useState("")
  const create = useTeamMutation((v: { name: string; adminId: string }) => api.post(API.teams, v), MSG.teamSaved)
  if (admins.length === 0) return <p className="text-sm text-muted-foreground">{MSG.teamNoAdmins}</p>
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        create.mutate({ name, adminId }, { onSuccess: () => { setName(""); setAdminId("") } })
      }}
    >
      <Input aria-label={MSG.teamName} placeholder={MSG.teamName} value={name} onChange={(e) => setName(e.target.value)} className="w-56" />
      <AdminPicker value={adminId} admins={admins} onChange={setAdminId} />
      <Button type="submit" disabled={!name.trim() || !adminId || create.isPending}>{MSG.teamCreate}</Button>
    </form>
  )
}

function TeamCard({ team, isOwner, admins }: { team: Team; isOwner: boolean; admins: AdminUser[] }) {
  const [email, setEmail] = useState("")
  const [name, setName] = useState(team.name)
  const update = useTeamMutation((v: { name?: string; adminId?: string }) => api.patch(API.team(team.id), v), MSG.teamSaved)
  const remove = useTeamMutation(() => api.del(API.team(team.id)), MSG.teamDeleted)
  const add = useTeamMutation((v: { email: string }) => api.post(API.teamMembers(team.id), v), MSG.teamMemberAdded)
  const drop = useTeamMutation((userId: string) => api.del(API.teamMember(team.id, userId)), MSG.teamMemberRemoved)

  return (
    <section className="rounded-md border border-border p-3" aria-label={team.name}>
      <div className="flex flex-wrap items-center gap-2">
        {isOwner ? (
          <>
            <Input aria-label={MSG.teamName} value={name} onChange={(e) => setName(e.target.value)} className="w-48" />
            <Button variant="outline" size="sm" disabled={!name.trim() || name === team.name || update.isPending} onClick={() => update.mutate({ name })}>{MSG.teamRename}</Button>
            <AdminPicker value={team.admin.id} admins={admins} onChange={(id) => id && update.mutate({ adminId: id })} />
            <Button variant="destructive" size="sm" onClick={() => { if (confirm(MSG.confirmDeleteTeam)) remove.mutate(undefined) }}>{MSG.teamDelete}</Button>
          </>
        ) : (
          <h3 className="font-semibold">{team.name}</h3>
        )}
        <span className="text-xs text-muted-foreground">{MSG.teamAdmin}: {team.admin.name ?? team.admin.email}</span>
      </div>
      <ul className="mt-3 flex flex-col gap-1">
        {team.members.length === 0 && <li className="text-sm text-muted-foreground">{MSG.teamNoMembers}</li>}
        {team.members.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
            <span>{m.name ?? m.email} <span className="text-xs text-muted-foreground">{m.email}</span></span>
            <Button variant="outline" size="sm" disabled={drop.isPending} onClick={() => drop.mutate(m.id)}>Remove</Button>
          </li>
        ))}
      </ul>
      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add.mutate({ email }, { onSuccess: () => setEmail("") })
        }}
      >
        <Input type="email" aria-label={MSG.teamMemberEmail} placeholder={MSG.teamMemberEmail} value={email} onChange={(e) => setEmail(e.target.value)} className="w-64" />
        <Button type="submit" size="sm" disabled={!email.trim() || add.isPending}>{MSG.teamAddMember}</Button>
      </form>
    </section>
  )
}

export function TeamsPanel() {
  const { data: me } = useMe()
  const isOwner = isOwnerRole(me?.role)
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => api.get<Team[]>(API.teams), staleTime: 30_000 })
  const users = useQuery({ queryKey: ["admin-users"], queryFn: () => api.get<AdminUser[]>(API.adminUsers), enabled: isOwner, staleTime: 30_000 })
  const admins = (users.data ?? []).filter((u) => u.role === "admin" && u.status === "approved")

  return (
    // The /team page normally sends the teams with the HTML. If it could not, this min height (taller on phones, where
    // the create form wraps to two rows) keeps the table below from moving while teams load (CLS).
    <section className="mb-6 flex min-h-56 flex-col gap-3 sm:min-h-44" aria-labelledby="teams-title">
      <h2 id="teams-title" className="text-lg font-semibold">{MSG.teamsTitle}</h2>
      {isOwner && <CreateTeamForm admins={admins} />}
      {teams.isError ? (
        <p role="alert" className="text-sm text-danger">{errorMessage(teams.error)}</p>
      ) : teams.isLoading ? (
        <div className="h-20 animate-pulse rounded-md bg-muted" aria-busy="true"><span className="sr-only">{MSG.loading}</span></div>
      ) : (teams.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">{isOwner ? MSG.teamsEmpty : MSG.teamsEmptyAdmin}</p>
      ) : (
        (teams.data ?? []).map((t) => <TeamCard key={t.id} team={t} isOwner={isOwner} admins={admins} />)
      )}
    </section>
  )
}
