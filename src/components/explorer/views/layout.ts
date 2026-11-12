// Purpose: cell sizes per view (design.md §3: tiles 300 px / 48 px icon, icons xl 256 · l 96 · m 48) and column maths.
import type { ViewMode } from "@/lib/types"

export type CellKind = "tile" | "icon" | "row" | "details" | "gallery"
export type ViewLayout = { kind: CellKind; cellW: number; cellH: number; icon: number; thumb: "s" | "m" | "l" }

export const VIEW_LAYOUT: Record<ViewMode, ViewLayout> = {
  tiles: { kind: "tile", cellW: 300, cellH: 76, icon: 48, thumb: "s" },
  xl: { kind: "icon", cellW: 280, cellH: 312, icon: 256, thumb: "m" },
  l: { kind: "icon", cellW: 120, cellH: 150, icon: 96, thumb: "m" },
  m: { kind: "icon", cellW: 88, cellH: 100, icon: 48, thumb: "s" },
  list: { kind: "row", cellW: 260, cellH: 28, icon: 16, thumb: "s" },
  details: { kind: "details", cellW: 0, cellH: 32, icon: 16, thumb: "s" },
  gallery: { kind: "gallery", cellW: 200, cellH: 200, icon: 96, thumb: "m" },
}

/** On phones tiles collapse to a one-column list; on touch screens rows grow to 44 px targets. */
export function effectiveLayout(view: ViewMode, opts: { narrow: boolean; coarse: boolean }): ViewLayout {
  const base = VIEW_LAYOUT[view]
  if (view === "tiles" && opts.narrow) return { ...base, cellW: 0, cellH: 56, icon: 32 }
  if (opts.coarse && (base.kind === "row" || base.kind === "details")) return { ...base, cellH: 44 }
  return base
}

export function columnCount(layout: ViewLayout, width: number): number {
  if (layout.cellW === 0 || width <= 0) return 1
  return Math.max(1, Math.floor(width / layout.cellW))
}

export const VIEW_LABELS: Record<ViewMode, string> = {
  xl: "Extra large icons",
  l: "Large icons",
  m: "Medium icons",
  list: "List",
  details: "Details",
  tiles: "Tiles",
  gallery: "Gallery",
}
