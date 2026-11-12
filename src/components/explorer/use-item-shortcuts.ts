// Purpose: item shortcuts on a folder page (Ctrl+X/C/V, F2, Delete, Ctrl+Shift+N, Ctrl+A, Enter, Space, Esc, Alt+Enter).
import * as React from "react"
import type { CommandId } from "./commands"
import { isTextField, shortcutFor, type ShortcutAction } from "./keyboard"
import { useExplorerStore } from "./store"

const COMMAND_FOR: Partial<Record<ShortcutAction, CommandId>> = {
  cut: "cut",
  copy: "copy",
  paste: "paste",
  rename: "rename",
  delete: "delete",
  newFolder: "newFolder",
  selectAll: "selectAll",
  open: "open",
  preview: "preview",
  properties: "properties",
}

/** Enter/Space only act when focus is on the items grid, so they still press buttons and links elsewhere. */
const GRID_ONLY: ReadonlySet<ShortcutAction> = new Set(["open", "preview"])
/** Clipboard keys keep their normal text meaning outside the grid when text is selected or the command is off. */
const CLIPBOARD: ReadonlySet<ShortcutAction> = new Set(["cut", "copy", "paste", "selectAll"])

function hasTextSelection(): boolean {
  return (window.getSelection()?.toString().length ?? 0) > 0
}

export function useItemShortcuts(run: (id: CommandId) => void, isEnabled: (id: CommandId) => boolean = () => true) {
  const runRef = React.useRef(run)
  runRef.current = run
  const enabledRef = React.useRef(isEnabled)
  enabledRef.current = isEnabled
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("[role=dialog], [role=menu]")) return
      const action = shortcutFor(e, isTextField(e.target))
      if (!action) return
      const inGrid = e.target instanceof HTMLElement && e.target.closest("[role=grid]") !== null
      if (GRID_ONLY.has(action) && !inGrid) return
      const store = useExplorerStore.getState()
      if (action === "escape") {
        if (isTextField(e.target)) return
        store.clearSelection()
        store.setClipboard(null)
      } else if (action === "detailsPane") {
        store.toggleDetails()
      } else {
        const id = COMMAND_FOR[action]
        if (!id) return
        if (CLIPBOARD.has(action) && ((!inGrid && hasTextSelection()) || !enabledRef.current(id))) return
        runRef.current(id)
      }
      e.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
}
