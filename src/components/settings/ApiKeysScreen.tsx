"use client"
// Purpose: Settings → API keys (prd F14): list, create (secret shown once), rotate, revoke, usage.
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Activity, KeyRound, Plus, RotateCcw, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { formatDate } from "@/lib/format"
import { MSG } from "@/lib/messages"
import type { ApiKeyCreated, ApiKeyRow } from "@/lib/types"
import { CreateKeyDialog } from "./CreateKeyDialog"
import { KeyUsageDrawer } from "./KeyUsageDrawer"
import { SecretDialog } from "./SecretDialog"

const KEYS_QUERY = ["api-keys"] as const

function KeyRow({ k, onUsage, onRotate, onRevoke }: { k: ApiKeyRow; onUsage: () => void; onRotate: () => void; onRevoke: () => void }) {
  const folders = k.folders.map((f) => f.path || f.name)
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-3 font-medium">{k.name}</td>
      <td className="pr-3 font-mono text-xs">{k.prefix}</td>
      <td className="pr-3"><div className="flex flex-wrap gap-1">{k.scopes.map((s) => <Badge key={s} variant="outline" className="font-mono">{s}</Badge>)}</div></td>
      <td className="max-w-56 pr-3 text-xs text-muted-foreground" title={folders.join("\n")}>{folders.join(", ")}</td>
      <td className="whitespace-nowrap pr-3 text-xs text-muted-foreground">{k.lastUsedAt ? formatDate(k.lastUsedAt) : "Never"}</td>
      <td className="whitespace-nowrap pr-3 text-xs text-muted-foreground">{k.expiresAt ? formatDate(k.expiresAt) : "Never"}</td>
      <td className="whitespace-nowrap text-right">
        <Button variant="ghost" size="sm" onClick={onUsage} aria-label={`Usage of ${k.name}`}><Activity aria-hidden /> Usage</Button>
        <Button variant="ghost" size="sm" onClick={onRotate} aria-label={`Rotate ${k.name}`}><RotateCcw aria-hidden /> Rotate</Button>
        <Button variant="ghost" size="sm" className="text-danger" onClick={onRevoke} aria-label={`Revoke ${k.name}`}><Trash2 aria-hidden /> Revoke</Button>
      </td>
    </tr>
  )
}

export function ApiKeysScreen() {
  const qc = useQueryClient()
  const keys = useQuery({ queryKey: KEYS_QUERY, queryFn: () => api.get<ApiKeyRow[]>(API.apiKeys) })
  const [creating, setCreating] = React.useState(false)
  const [secret, setSecret] = React.useState<string | null>(null)
  const [usageKey, setUsageKey] = React.useState<ApiKeyRow | null>(null)

  const refresh = () => void qc.invalidateQueries({ queryKey: KEYS_QUERY })
  const onCreated = (created: ApiKeyCreated) => {
    setCreating(false)
    setSecret(created.secret)
    refresh()
  }
  const rotate = async (k: ApiKeyRow) => {
    if (!window.confirm(MSG.confirmRotateKey)) return
    try {
      onCreated(await api.post<ApiKeyCreated>(API.apiKeyRotate(k.id)))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const revoke = async (k: ApiKeyRow) => {
    if (!window.confirm(MSG.confirmRevokeKey)) return
    try {
      await api.del(API.apiKey(k.id))
      toast.success("API key revoked")
      refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Keys let other systems read, upload and link files in the folders you choose.</p>
        <Button onClick={() => setCreating(true)}><Plus aria-hidden /> Create key</Button>
      </div>
      {keys.isLoading && <div className="h-24 animate-pulse rounded-md bg-muted" aria-busy="true" />}
      {keys.isError && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm">
          <span className="flex-1">{errorMessage(keys.error)}</span>
          <Button size="sm" variant="outline" onClick={() => void keys.refetch()}>{MSG.retry}</Button>
        </div>
      )}
      {keys.data?.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border p-8 text-center text-muted-foreground">
          <KeyRound className="h-6 w-6" aria-hidden /> {MSG.apiKeysEmpty}
        </div>
      )}
      {keys.data && keys.data.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">Name</th><th>Prefix</th><th>Scopes</th><th>Folders</th><th>Last used</th><th>Expires</th><th /></tr>
            </thead>
            <tbody className="[&_td:first-child]:pl-3">
              {keys.data.map((k) => (
                <KeyRow key={k.id} k={k} onUsage={() => setUsageKey(k)} onRotate={() => void rotate(k)} onRevoke={() => void revoke(k)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CreateKeyDialog open={creating} onOpenChange={setCreating} onCreated={onCreated} />
      <SecretDialog title="Your new API key" secret={secret} warning={MSG.apiKeySecretWarning} onClose={() => setSecret(null)} />
      <KeyUsageDrawer apiKey={usageKey} onClose={() => setUsageKey(null)} />
    </section>
  )
}
