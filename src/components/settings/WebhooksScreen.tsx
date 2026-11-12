"use client"
// Purpose: Settings → Webhooks (prd F18): list, add (secret once), delete, and the deliveries table per webhook.
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronDown, Plus, Trash2, Webhook } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { formatDate } from "@/lib/format"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { WebhookCreated, WebhookDelivery, WebhookRow } from "@/lib/types"
import { CreateWebhookDialog } from "./CreateWebhookDialog"
import { SecretDialog } from "./SecretDialog"

const HOOKS_QUERY = ["webhooks"] as const
const STATE_CLASS: Record<WebhookDelivery["state"], string> = { delivered: "text-success", pending: "text-warning", failed: "text-danger" }

function Deliveries({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["webhook-deliveries", id], queryFn: () => api.get<WebhookDelivery[]>(API.webhookDeliveries(id)), staleTime: 10_000 })
  if (q.isLoading) return <div className="m-2 h-12 animate-pulse rounded-md bg-muted" aria-busy="true" />
  if (q.isError) return <p role="alert" className="p-2 text-sm text-danger">{errorMessage(q.error)}</p>
  if (!q.data?.length) return <p className="p-2 text-sm text-muted-foreground">No deliveries yet.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr><th className="px-2 py-1">Created</th><th>State</th><th>Attempts</th><th>Last status</th><th>Last error</th><th>Delivered</th></tr>
        </thead>
        <tbody>
          {q.data.map((d) => (
            <tr key={d.id} className="border-t border-border">
              <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">{formatDate(d.createdAt)}</td>
              <td className={STATE_CLASS[d.state]}>{d.state}</td>
              <td>{d.attempts}</td>
              <td>{d.lastStatus ?? "—"}</td>
              <td className="max-w-48 truncate text-xs text-muted-foreground" title={d.lastError ?? undefined}>{d.lastError ?? "—"}</td>
              <td className="whitespace-nowrap text-muted-foreground">{d.deliveredAt ? formatDate(d.deliveredAt) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function HookCard({ hook, folder, onDelete }: { hook: WebhookRow; folder: string; onDelete: () => void }) {
  const [open, setOpen] = React.useState(false)
  return (
    <li className="rounded-md border border-border">
      <div className="flex flex-wrap items-center gap-2 p-3">
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-sm" title={hook.url}>{hook.url}</div>
          <div className="text-xs text-muted-foreground">{folder} · added {formatDate(hook.createdAt)}{hook.active ? "" : " · inactive"}</div>
        </div>
        <div className="flex flex-wrap gap-1">{hook.events.map((e) => <Badge key={e} variant="outline" className="font-mono">{e}</Badge>)}</div>
        <Button variant="ghost" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden /> Deliveries
        </Button>
        <Button variant="ghost" size="sm" className="text-danger" onClick={onDelete} aria-label={`Delete webhook ${hook.url}`}><Trash2 aria-hidden /> Delete</Button>
      </div>
      {open && <div className="border-t border-border"><Deliveries id={hook.id} /></div>}
    </li>
  )
}

export function WebhooksScreen() {
  const qc = useQueryClient()
  const hooks = useQuery({ queryKey: HOOKS_QUERY, queryFn: () => api.get<WebhookRow[]>(API.webhooks) })
  const [creating, setCreating] = React.useState(false)
  const [secret, setSecret] = React.useState<string | null>(null)

  const onCreated = (created: WebhookCreated) => {
    setCreating(false)
    setSecret(created.secret)
    void qc.invalidateQueries({ queryKey: HOOKS_QUERY })
  }
  const remove = async (hook: WebhookRow) => {
    if (!window.confirm(MSG.confirmDeleteWebhook)) return
    try {
      await api.del(API.webhook(hook.id))
      toast.success("Webhook deleted")
      void qc.invalidateQueries({ queryKey: HOOKS_QUERY })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Deliveries are signed with HMAC-SHA256 and retried for 24 hours.</p>
        <Button onClick={() => setCreating(true)}><Plus aria-hidden /> Add webhook</Button>
      </div>
      {hooks.isLoading && <div className="h-24 animate-pulse rounded-md bg-muted" aria-busy="true" />}
      {hooks.isError && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm">
          <span className="flex-1">{errorMessage(hooks.error)}</span>
          <Button size="sm" variant="outline" onClick={() => void hooks.refetch()}>{MSG.retry}</Button>
        </div>
      )}
      {hooks.data?.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-border p-8 text-center text-muted-foreground">
          <Webhook className="h-6 w-6" aria-hidden /> {MSG.webhooksEmpty}
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {hooks.data?.map((h) => <HookCard key={h.id} hook={h} folder={h.folderPath ?? "…"} onDelete={() => void remove(h)} />)}
      </ul>
      <CreateWebhookDialog open={creating} onOpenChange={setCreating} onCreated={onCreated} />
      <SecretDialog title="Webhook signing secret" secret={secret} warning={MSG.webhookSecretWarning} onClose={() => setSecret(null)} />
    </section>
  )
}
