// Purpose: Windows Explorer shortcuts (prd F12) → explorer actions. Pure, so it is unit-tested without a DOM.

export type ShortcutAction =
  | "cut" | "copy" | "paste" | "rename" | "delete" | "newFolder"
  | "back" | "forward" | "up" | "selectAll" | "editAddress" | "search"
  | "open" | "preview" | "escape" | "properties" | "detailsPane"

export type KeyInput = { key: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean }

/** `inTextField`: focus is in an input/textarea, where only Esc and the global Ctrl+L / Ctrl+F / Ctrl+E apply. */
export function shortcutFor(e: KeyInput, inTextField: boolean): ShortcutAction | null {
  const ctrl = Boolean(e.ctrlKey || e.metaKey)
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key

  if (ctrl && !e.altKey && key === "l") return "editAddress"
  if (ctrl && !e.altKey && (key === "f" || key === "e")) return "search"
  if (key === "Escape") return "escape"
  if (inTextField) return null

  if (e.altKey && !ctrl) {
    if (e.shiftKey) return key === "p" ? "detailsPane" : null
    if (key === "Enter") return "properties"
    if (key === "ArrowLeft") return "back"
    if (key === "ArrowRight") return "forward"
    if (key === "ArrowUp") return "up"
    return null
  }
  if (ctrl && e.shiftKey && key === "n") return "newFolder"
  if (ctrl && !e.shiftKey) {
    if (key === "x") return "cut"
    if (key === "c") return "copy"
    if (key === "v") return "paste"
    if (key === "a") return "selectAll"
    return null
  }
  if (e.shiftKey) return null
  if (key === "F2") return "rename"
  if (key === "Delete") return "delete"
  if (key === "Backspace") return "up"
  if (key === "Enter") return "open"
  if (key === " ") return "preview"
  return null
}

/** Next focus index for arrow keys in a grid of `columns` (details/list views use 1 column). */
export function moveFocus(key: string, index: number, count: number, columns: number): number | null {
  if (count === 0) return null
  const from = index < 0 ? 0 : index
  let next: number
  switch (key) {
    case "ArrowRight": next = from + 1; break
    case "ArrowLeft": next = from - 1; break
    case "ArrowDown": next = index < 0 ? 0 : from + columns; break
    case "ArrowUp": next = from - columns; break
    case "Home": next = 0; break
    case "End": next = count - 1; break
    case "PageDown": next = from + columns * 5; break
    case "PageUp": next = from - columns * 5; break
    default: return null
  }
  return Math.max(0, Math.min(count - 1, next))
}

export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT"
}
