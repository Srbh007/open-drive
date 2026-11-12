// Purpose: UI-only explorer state (architecture.md §8): view, sort, selection, clipboard, panes, rename, history.
// Server data stays in TanStack Query; the reducers below are pure so they can be unit-tested.
import { create } from "zustand"
import type { SortDir, SortKey, ViewMode } from "@/lib/types"

export type ClipboardState = { mode: "cut" | "copy"; ids: string[]; driveId: string } | null
export type SelectMods = { ctrl?: boolean; shift?: boolean }
export type Selection = { ids: ReadonlySet<string>; anchor: string | null; focus: string | null }
export type History = { entries: string[]; index: number }

export const VIEW_MODES: readonly ViewMode[] = ["xl", "l", "m", "list", "details", "tiles", "gallery"]
export const SORT_KEYS: readonly SortKey[] = ["name", "modifiedAt", "type", "size"]
const PREFS_KEY = "od.explorer.prefs"

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null, focus: null }

/** Windows click semantics: plain = only this, Ctrl = toggle, Shift = range from the anchor (Ctrl+Shift adds the range). */
export function applySelect(sel: Selection, id: string, mods: SelectMods, order: readonly string[]): Selection {
  if (mods.shift && sel.anchor && order.includes(sel.anchor)) {
    const a = order.indexOf(sel.anchor)
    const b = order.indexOf(id)
    if (b === -1) return sel
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1)
    const ids = new Set(mods.ctrl ? [...sel.ids, ...range] : range)
    return { ids, anchor: sel.anchor, focus: id }
  }
  if (mods.ctrl) {
    const ids = new Set(sel.ids)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    return { ids, anchor: id, focus: id }
  }
  return { ids: new Set([id]), anchor: id, focus: id }
}

export function selectAll(order: readonly string[]): Selection {
  return { ids: new Set(order), anchor: order[0] ?? null, focus: order[0] ?? null }
}

export function invertSelection(sel: Selection, order: readonly string[]): Selection {
  const ids = new Set(order.filter((id) => !sel.ids.has(id)))
  return { ids, anchor: sel.anchor, focus: sel.focus }
}

/** Keeps Back/Forward in step with the URL, whether it changed by our buttons, a link or the browser's own Back. */
export function reconcileHistory(h: History, url: string): History {
  if (h.entries[h.index] === url) return h
  if (h.index > 0 && h.entries[h.index - 1] === url) return { entries: h.entries, index: h.index - 1 }
  if (h.entries[h.index + 1] === url) return { entries: h.entries, index: h.index + 1 }
  const entries = [...h.entries.slice(0, h.index + 1), url]
  return { entries, index: entries.length - 1 }
}

export function nextSort(current: { key: SortKey; dir: SortDir }, key: SortKey): { key: SortKey; dir: SortDir } {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" }
  return { key, dir: key === "modifiedAt" || key === "size" ? "desc" : "asc" }
}

type Prefs = { view: ViewMode; sort: { key: SortKey; dir: SortDir } }

export function parsePrefs(raw: string | null): Partial<Prefs> {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== "object" || value === null) return {}
    const v = value as { view?: unknown; sort?: { key?: unknown; dir?: unknown } } // shape checked field by field below
    const out: Partial<Prefs> = {}
    if (VIEW_MODES.includes(v.view as ViewMode)) out.view = v.view as ViewMode // membership checked
    const key = v.sort?.key
    const dir = v.sort?.dir
    if (SORT_KEYS.includes(key as SortKey) && (dir === "asc" || dir === "desc")) out.sort = { key: key as SortKey, dir } // membership checked
    return out
  } catch {
    return {}
  }
}

function savePrefs(prefs: Prefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // Storage can be blocked (private mode, quota); the preference then lasts for this tab only.
  }
}

type ExplorerState = {
  view: ViewMode
  sort: { key: SortKey; dir: SortDir }
  selection: Selection
  clipboard: ClipboardState
  detailsOpen: boolean
  navOpen: boolean
  renamingId: string | null
  editingAddress: boolean
  history: History
  loadPrefs: () => void
  setView: (view: ViewMode) => void
  setSort: (key: SortKey, dir?: SortDir) => void
  select: (id: string, mods: SelectMods, order: readonly string[]) => void
  setSelection: (sel: Selection) => void
  clearSelection: () => void
  setClipboard: (clipboard: ClipboardState) => void
  toggleDetails: (open?: boolean) => void
  setNavOpen: (open: boolean) => void
  setRenaming: (id: string | null) => void
  setEditingAddress: (editing: boolean) => void
  trackLocation: (url: string) => void
}

export const useExplorerStore = create<ExplorerState>((set, get) => ({
  view: "tiles",
  sort: { key: "name", dir: "asc" },
  selection: EMPTY_SELECTION,
  clipboard: null,
  detailsOpen: false,
  navOpen: false,
  renamingId: null,
  editingAddress: false,
  history: { entries: [], index: -1 },
  loadPrefs: () => {
    let raw: string | null = null
    try {
      raw = window.localStorage.getItem(PREFS_KEY)
    } catch {
      raw = null // blocked storage: keep the defaults
    }
    set(parsePrefs(raw))
  },
  setView: (view) => {
    set({ view })
    savePrefs({ view, sort: get().sort })
  },
  setSort: (key, dir) => {
    const sort = dir ? { key, dir } : nextSort(get().sort, key)
    set({ sort })
    savePrefs({ view: get().view, sort })
  },
  select: (id, mods, order) => set({ selection: applySelect(get().selection, id, mods, order) }),
  setSelection: (selection) => set({ selection }),
  clearSelection: () => set({ selection: EMPTY_SELECTION }),
  setClipboard: (clipboard) => set({ clipboard }),
  toggleDetails: (open) => set({ detailsOpen: open ?? !get().detailsOpen }),
  setNavOpen: (navOpen) => set({ navOpen }),
  setRenaming: (renamingId) => set({ renamingId }),
  setEditingAddress: (editingAddress) => set({ editingAddress }),
  trackLocation: (url) => set({ history: reconcileHistory(get().history, url), selection: EMPTY_SELECTION, renamingId: null }),
}))
