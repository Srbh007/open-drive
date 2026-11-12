"use client"
// Purpose: right-hand drawer with the last 100 calls made with an API key (method, route, status, time).
import { useQuery } from "@tanstack/react-query"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ApiKeyRow, ApiKeyUsageRow } from "@/lib/types"

export function KeyUsageDrawer({ apiKey, onClose }: { apiKey: ApiKeyRow | null; onClose: () => void }) {
  const q = useQuery({
    queryKey: ["api-key-usage", apiKey?.id],
    enabled: Boolean(apiKey),
    queryFn: () => api.get<ApiKeyUsageRow[]>(API.apiKeyUsage(apiKey?.id ?? "")),
  })
  return (
    <Dialog open={apiKey !== null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="left-auto right-0 top-0 h-dvh max-w-md translate-x-0 translate-y-0 overflow-y-auto rounded-none bg-card sm:rounded-none">
        <DialogHeader>
          <DialogTitle>Usage · {apiKey?.name}</DialogTitle>
          <DialogDescription>Last 100 requests made with this key.</DialogDescription>
        </DialogHeader>
        {q.isLoading && <div className="h-24 animate-pulse rounded-md bg-muted" aria-busy="true" />}
        {q.isError && <p role="alert" className="text-sm text-danger">{errorMessage(q.error)}</p>}
        {q.data && q.data.length === 0 && <p className="text-sm text-muted-foreground">This key hasn&apos;t been used yet.</p>}
        {q.data && q.data.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="py-1">When</th><th>Request</th><th className="text-right">Status</th></tr>
            </thead>
            <tbody>
              {q.data.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  <td className="whitespace-nowrap py-1 pr-2 text-muted-foreground">{formatDate(row.at)}</td>
                  <td className="break-all pr-2 font-mono text-xs">{row.method} {row.route}</td>
                  <td className={cn("text-right", row.status >= 400 ? "text-danger" : "text-success")}>{row.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DialogContent>
    </Dialog>
  )
}
