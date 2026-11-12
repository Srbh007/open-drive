import { describe, expect, it } from "vitest"
import { moveFocus, shortcutFor } from "./keyboard"

describe("shortcutFor", () => {
  const cases: [Parameters<typeof shortcutFor>[0], string | null][] = [
    [{ key: "x", ctrlKey: true }, "cut"],
    [{ key: "C", ctrlKey: true }, "copy"],
    [{ key: "v", metaKey: true }, "paste"],
    [{ key: "F2" }, "rename"],
    [{ key: "Delete" }, "delete"],
    [{ key: "N", ctrlKey: true, shiftKey: true }, "newFolder"],
    [{ key: "ArrowLeft", altKey: true }, "back"],
    [{ key: "ArrowRight", altKey: true }, "forward"],
    [{ key: "ArrowUp", altKey: true }, "up"],
    [{ key: "Backspace" }, "up"],
    [{ key: "a", ctrlKey: true }, "selectAll"],
    [{ key: "l", ctrlKey: true }, "editAddress"],
    [{ key: "f", ctrlKey: true }, "search"],
    [{ key: "e", ctrlKey: true }, "search"],
    [{ key: "Enter" }, "open"],
    [{ key: " " }, "preview"],
    [{ key: "Escape" }, "escape"],
    [{ key: "Enter", altKey: true }, "properties"],
    [{ key: "P", altKey: true, shiftKey: true }, "detailsPane"],
    [{ key: "q" }, null],
    [{ key: "ArrowDown" }, null],
  ]
  it.each(cases)("%o → %s", (input, expected) => {
    expect(shortcutFor(input, false)).toBe(expected)
  })

  it("leaves typing alone inside text fields but keeps Esc, Ctrl+L and Ctrl+F", () => {
    expect(shortcutFor({ key: "Backspace" }, true)).toBeNull()
    expect(shortcutFor({ key: "a", ctrlKey: true }, true)).toBeNull()
    expect(shortcutFor({ key: "Delete" }, true)).toBeNull()
    expect(shortcutFor({ key: "Escape" }, true)).toBe("escape")
    expect(shortcutFor({ key: "l", ctrlKey: true }, true)).toBe("editAddress")
    expect(shortcutFor({ key: "f", ctrlKey: true }, true)).toBe("search")
  })
})

describe("moveFocus", () => {
  it("moves by one horizontally and by a row vertically, clamped", () => {
    expect(moveFocus("ArrowRight", 0, 10, 4)).toBe(1)
    expect(moveFocus("ArrowLeft", 0, 10, 4)).toBe(0)
    expect(moveFocus("ArrowDown", 1, 10, 4)).toBe(5)
    expect(moveFocus("ArrowDown", 8, 10, 4)).toBe(9)
    expect(moveFocus("ArrowUp", 5, 10, 4)).toBe(1)
    expect(moveFocus("Home", 5, 10, 4)).toBe(0)
    expect(moveFocus("End", 5, 10, 4)).toBe(9)
  })

  it("starts at the first item when nothing is focused, ignores other keys and empty lists", () => {
    expect(moveFocus("ArrowDown", -1, 10, 4)).toBe(0)
    expect(moveFocus("a", 2, 10, 4)).toBeNull()
    expect(moveFocus("ArrowDown", 0, 0, 4)).toBeNull()
  })
})
