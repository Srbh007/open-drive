"use client"
// Purpose: Links — every share/image/raw link with its kind, views and expiry; Copy uses the row URL, Revoke deletes it.
import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { Copy, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { driveColor } from "@/lib/drive-color"
import { formatDate } from "@/lib/format"
import { MSG } from "@/lib/messages"
import { cn } from "@/lib/utils"
import type { LinkKind, ShareLinkRow } from "@/lib/types"

const KIND_LABELS: Record<LinkKind, string> = { edit: "Edit", view: "View only", image: "Image", raw: "Raw file" }
const FILTERS: { id: LinkKind | "all"; label: string }[] = [{ id: "all", label: "All" }, { id: "edit", label: "Edit" }, { id: "view", label: "View only" }, { id: "image", label: "Image" }, { id: "raw", label: "Raw file" }]

export default function LinksPage() {
  const [filter, setFilter] = React.useState<LinkKind | "all">("all")
  const links = useQuery({ queryKey: ["links"], queryFn: () => api.get<ShareLinkRow[]>(API.shareLinks) })
  const rows = (links.data ?? []).filter((l) => filter === "all" || l.kind === filter)

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success("Link copied")
    } catch {
      toast.error("Couldn't copy the link.")
    }
  }
  const revokeLink = async (slug: string) => {
    if (!window.confirm(MSG.confirmRevokeLink)) return
    try {
      await api.del(API.shareLink(slug))
      toast.success("Link revoked")
      void links.refetch()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-xl font-semibold">Links</h1>
      <div role="tablist" aria-label="Link kind" className="flex flex-wrap gap-1">
        {FILTERS.map((f) => (
          <button key={f.id} role="tab" aria-selected={filter === f.id} type="button" onClick={() => setFilter(f.id)} className={cn("od-toolbar-btn od-focus border border-border", filter === f.id && "bg-selected")}>
            {f.label}
          </button>
        ))}
      </div>
      {links.isLoading && <div className="h-32 animate-pulse rounded-md bg-muted" aria-busy="true" />}
      {links.isError && (
        <div role="alert" className="flex items-center gap-3 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm">
          <span className="flex-1">{errorMessage(links.error)}</span>
          <Button size="sm" variant="outline" onClick={() => void links.refetch()}>{MSG.retry}</Button>
        </div>
      )}
      {links.data && rows.length === 0 && (
        <p className="rounded-md border border-dashed border-border p-8 text-center text-muted-foreground">{filter === "raw" ? MSG.rawLinksEmpty : MSG.linksEmpty}</p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">File</th><th>Kind</th><th>Views</th><th>Created</th><th>Expires</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((link) => (
                <tr key={link.slug} className="border-t border-border">
                  <td className="px-3 py-2">
                    <span className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: driveColor(link.driveColor) }} aria-hidden />
                      <span className="truncate">{link.fileName}</span>
                      {link.hasPassword && <Badge variant="secondary">Password</Badge>}
                    </span>
                  </td>
                  <td><Badge variant="outline">{KIND_LABELS[link.kind]}</Badge></td>
                  <td>{link.views}</td>
                  <td className="whitespace-nowrap text-muted-foreground">{formatDate(link.createdAt)}</td>
                  <td className="whitespace-nowrap text-muted-foreground">{link.expiresAt ? formatDate(link.expiresAt) : "Never"}</td>
                  <td className="whitespace-nowrap pr-2 text-right">
                    <Button variant="ghost" size="sm" onClick={() => void copyLink(link.url)} aria-label={`Copy link to ${link.fileName}`}><Copy aria-hidden /> Copy</Button>
                    <Button variant="ghost" size="sm" className="text-danger" onClick={() => void revokeLink(link.slug)} aria-label={`Revoke link to ${link.fileName}`}><Trash2 aria-hidden /> Revoke</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
