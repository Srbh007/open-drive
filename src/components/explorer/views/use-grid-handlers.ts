// Purpose: pointer and keyboard handling for the items grid — Windows click selection, right-click, arrow-key roving focus.
import * as React from "react"
import type { FileItem } from "@/lib/types"
import { moveFocus } from "../keyboard"
import { applySelect, useExplorerStore } from "../store"

type Args = {
  items: readonly FileItem[]
  order: readonly string[]
  columns: number
  focusId: string | null
  scrollToRow: (row: number) => void
  onOpen: (item: FileItem) => void
  onContextMenu?: (e: React.MouseEvent, item: FileItem | null) => void
}

function focusItem(id: string) {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  })
}

export function useGridHandlers({ items, order, columns, focusId, scrollToRow, onOpen, onContextMenu }: Args) {
  const byId = React.useMemo(() => new Map(items.map((f) => [f.id, f])), [items])
  const itemFromEvent = (e: React.SyntheticEvent): FileItem | null => {
    if (!(e.target instanceof Element)) return null
    const el = e.target.closest("[data-item-id]")
    return el ? byId.get(el.getAttribute("data-item-id") ?? "") ?? null : null
  }

  const onClick = (e: React.MouseEvent) => {
    const item = itemFromEvent(e)
    const store = useExplorerStore.getState()
    if (!item) return store.clearSelection()
    store.select(item.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey }, order)
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    const item = itemFromEvent(e)
    if (item) onOpen(item)
  }

  const onRightClick = (e: React.MouseEvent) => {
    const item = itemFromEvent(e)
    const store = useExplorerStore.getState()
    if (item && !store.selection.ids.has(item.id)) store.select(item.id, {}, order)
    if (!item) store.clearSelection()
    onContextMenu?.(e, item)
  }

  // Arrows move focus and select (Shift extends, Ctrl moves focus only), like Explorer.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey) return
    const index = focusId ? order.indexOf(focusId) : -1
    const next = moveFocus(e.key, index, order.length, columns)
    if (next === null) return
    e.preventDefault()
    const id = order[next]
    const store = useExplorerStore.getState()
    const ctrl = e.ctrlKey || e.metaKey
    if (ctrl && !e.shiftKey) store.setSelection({ ...store.selection, focus: id })
    else store.setSelection(applySelect(store.selection, id, { shift: e.shiftKey, ctrl }, order))
    scrollToRow(Math.floor(next / columns))
    focusItem(id)
  }

  return { onClick, onDoubleClick, onContextMenu: onRightClick, onKeyDown }
}
