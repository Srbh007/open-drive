"use client"
// Purpose: Details view column headers (Name · Date modified · Type · Size · Drive); clicking sorts, arrow shows direction.
// The header sits outside the item grid (ItemsView), so it carries no row/columnheader roles (a row needs a grid
// parent); the sort state is spoken from each button's name instead.
import { ChevronDown, ChevronUp } from "lucide-react"
import { cn } from "@/lib/utils"
import type { SortKey } from "@/lib/types"
import { useExplorerStore } from "../store"
import { DETAILS_COLUMNS } from "./ItemCell"

const COLUMNS: { label: string; key: SortKey | null; className?: string }[] = [
  { label: "Name", key: "name" },
  { label: "Date modified", key: "modifiedAt", className: "hidden sm:flex" },
  { label: "Type", key: "type", className: "hidden lg:flex" },
  { label: "Size", key: "size", className: "justify-end" },
  { label: "Drive", key: null, className: "hidden lg:flex" },
]

export function DetailsHeader() {
  const sort = useExplorerStore((s) => s.sort)
  const setSort = useExplorerStore((s) => s.setSort)
  return (
    <div className={cn("grid shrink-0 gap-3 border-b border-border px-4 text-xs text-muted-foreground", DETAILS_COLUMNS)}>
      {COLUMNS.map((col) => {
        const active = col.key !== null && sort.key === col.key
        const Arrow = sort.dir === "asc" ? ChevronUp : ChevronDown
        return (
          <div key={col.label} className={cn("flex", col.className)}>
            {col.key ? (
              <button type="button" aria-label={active ? `${col.label}, sorted ${sort.dir === "asc" ? "ascending" : "descending"}` : undefined} className="od-focus flex h-8 min-w-0 items-center gap-1 rounded-sm px-1 hover:bg-accent" onClick={() => col.key && setSort(col.key)}>
                <span className="truncate">{col.label}</span>
                {active && <Arrow className="h-3 w-3 shrink-0" aria-hidden />}
              </button>
            ) : (
              <span className="flex h-8 items-center px-1">{col.label}</span>
            )}
          </div>
        )
      })}
    </div>
  )
}
