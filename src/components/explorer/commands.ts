// Purpose: which explorer commands apply right now and why not (design.md §3: disabled buttons, tooltip reason).
// Pure: the command bar, context menus, details pane and keyboard all read the same answer.
import { MSG } from "@/lib/messages"
import { canEditInGoogle } from "@/lib/viewers"
import type { FileItem } from "@/lib/types"
import type { ClipboardState } from "./store"

export type CommandId =
  | "open" | "preview" | "newFolder" | "uploadFiles" | "uploadFolder"
  | "cut" | "copy" | "paste" | "rename" | "delete" | "download"
  | "shareEdit" | "shareView" | "shareImage" | "shareRaw"
  | "editInGoogle" | "properties" | "selectAll" | "invertSelection" | "socialSetup"

export type CommandContext = {
  /** A Drive (or folder in it) is open — not This PC or search results across Drives. */
  inFolder: boolean
  /** Search results are showing (no "current folder" to create or paste into). */
  isSearch: boolean
  selected: readonly FileItem[]
  itemCount: number
  canEdit: boolean
  isAdmin: boolean
  clipboard: ClipboardState
}

/** `label` overrides the static label when it depends on the selection (e.g. bulk share counts). */
export type CommandState = { enabled: boolean; reason?: string; label?: string }

const ON: CommandState = { enabled: true }
const off = (reason?: string): CommandState => ({ enabled: false, reason })

function bulkable(state: CommandState, count: number, what: string): CommandState {
  return count > 1 && state.enabled ? { ...state, label: `Copy ${what} for ${count} files` } : state
}

export function commandStates(ctx: CommandContext): Record<CommandId, CommandState> {
  const { selected, canEdit } = ctx
  const one = selected.length === 1 ? selected[0] : null
  const some = selected.length > 0
  const files = selected.filter((f) => !f.isFolder)
  const editGate = (applies: boolean): CommandState => (!applies ? off() : canEdit ? ON : off(MSG.cantEdit))
  const canCreateHere = ctx.inFolder && !ctx.isSearch

  return {
    open: one ? ON : off(),
    preview: one && !one.isFolder ? ON : off(),
    newFolder: editGate(canCreateHere),
    uploadFiles: editGate(canCreateHere),
    uploadFolder: editGate(canCreateHere),
    cut: editGate(some),
    copy: some ? ON : off(),
    paste: editGate(canCreateHere && Boolean(ctx.clipboard && ctx.clipboard.ids.length > 0)),
    rename: editGate(Boolean(one)),
    delete: editGate(some),
    download: files.length > 0 && files.length === selected.length ? ON : off(),
    // Share links need edit rights (Drive or folder grant); with several files selected they become bulk
    // actions that copy "name<TAB>link" rows for spreadsheets (prd F25). The server skips what doesn't fit.
    shareEdit: bulkable(editGate(some), selected.length, "edit links"),
    shareView: bulkable(editGate(some), selected.length, "view-only links"),
    shareImage: bulkable(editGate(selected.some((f) => f.mimeType.startsWith("image/"))), selected.length, "image links"),
    shareRaw: bulkable(editGate(files.length > 0), selected.length, "raw links"),
    editInGoogle: editGate(Boolean(one && !one.isFolder && canEditInGoogle(one.mimeType))),
    properties: one ? ON : off(),
    selectAll: ctx.itemCount > 0 ? ON : off(),
    invertSelection: ctx.itemCount > 0 ? ON : off(),
    socialSetup: ctx.isAdmin && one?.isFolder ? ON : off(),
  }
}
