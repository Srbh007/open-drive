"use client"
// Purpose: status bar — "58 items | 1 item selected | 441 KB" (design.md §3 StatusBar).
import { formatBytes } from "@/lib/format"
import type { FileItem } from "@/lib/types"

export function statusText(total: number, selected: readonly Pick<FileItem, "size" | "isFolder">[]): string[] {
  const parts = [`${total} ${total === 1 ? "item" : "items"}`]
  if (selected.length > 0) {
    parts.push(`${selected.length} ${selected.length === 1 ? "item" : "items"} selected`)
    const files = selected.filter((f) => !f.isFolder)
    if (files.length > 0) parts.push(formatBytes(files.reduce((sum, f) => sum + Number(f.size), 0)))
  }
  return parts
}

export function StatusBar({ total, selected }: { total: number; selected: readonly FileItem[] }) {
  return (
    <div role="status" aria-live="polite" className="flex h-6 shrink-0 items-center gap-3 border-t border-border bg-muted px-3 text-xs text-muted-foreground">
      {statusText(total, selected).map((part, i) => (
        <span key={i} className="flex items-center gap-3">
          {i > 0 && <span className="h-3 w-px bg-border" aria-hidden />}
          {part}
        </span>
      ))}
    </div>
  )
}
