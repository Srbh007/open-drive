import { beforeEach, describe, expect, it } from "vitest"
import { applySelect, EMPTY_SELECTION, invertSelection, nextSort, parsePrefs, reconcileHistory, selectAll, useExplorerStore } from "./store"

const ORDER = ["a", "b", "c", "d", "e"]

describe("applySelect", () => {
  it("plain click selects only the item and sets the anchor", () => {
    const s = applySelect({ ids: new Set(["x"]), anchor: "x", focus: "x" }, "b", {}, ORDER)
    expect([...s.ids]).toEqual(["b"])
    expect(s.anchor).toBe("b")
  })

  it("ctrl toggles", () => {
    let s = applySelect(EMPTY_SELECTION, "a", {}, ORDER)
    s = applySelect(s, "c", { ctrl: true }, ORDER)
    expect([...s.ids].sort()).toEqual(["a", "c"])
    s = applySelect(s, "a", { ctrl: true }, ORDER)
    expect([...s.ids]).toEqual(["c"])
  })

  it("shift selects the range from the anchor in either direction", () => {
    const s = applySelect(applySelect(EMPTY_SELECTION, "d", {}, ORDER), "b", { shift: true }, ORDER)
    expect([...s.ids].sort()).toEqual(["b", "c", "d"])
    expect(s.anchor).toBe("d")
    expect(s.focus).toBe("b")
  })

  it("ctrl+shift adds the range to the existing selection", () => {
    let s = applySelect(EMPTY_SELECTION, "a", {}, ORDER)
    s = applySelect(s, "d", { ctrl: true }, ORDER)
    s = applySelect(s, "e", { ctrl: true, shift: true }, ORDER)
    expect([...s.ids].sort()).toEqual(["a", "d", "e"])
  })

  it("select all and invert", () => {
    const all = selectAll(ORDER)
    expect(all.ids.size).toBe(5)
    const inv = invertSelection({ ids: new Set(["a", "b"]), anchor: "a", focus: "b" }, ORDER)
    expect([...inv.ids]).toEqual(["c", "d", "e"])
  })
})

describe("reconcileHistory", () => {
  it("pushes new URLs and truncates forward history", () => {
    let h = reconcileHistory({ entries: [], index: -1 }, "/drive")
    h = reconcileHistory(h, "/drive/1")
    h = reconcileHistory(h, "/drive/1/2")
    expect(h).toEqual({ entries: ["/drive", "/drive/1", "/drive/1/2"], index: 2 })
    h = reconcileHistory(h, "/drive/1") // browser Back
    expect(h.index).toBe(1)
    h = reconcileHistory(h, "/drive/1/2") // browser Forward
    expect(h.index).toBe(2)
    h = reconcileHistory(reconcileHistory(h, "/drive/1"), "/links")
    expect(h).toEqual({ entries: ["/drive", "/drive/1", "/links"], index: 2 })
  })

  it("is a no-op for the current URL", () => {
    const h = { entries: ["/a"], index: 0 }
    expect(reconcileHistory(h, "/a")).toBe(h)
  })
})

describe("sort and prefs", () => {
  it("toggles direction on the same key; dates and sizes start descending", () => {
    expect(nextSort({ key: "name", dir: "asc" }, "name")).toEqual({ key: "name", dir: "desc" })
    expect(nextSort({ key: "name", dir: "asc" }, "size")).toEqual({ key: "size", dir: "desc" })
    expect(nextSort({ key: "size", dir: "desc" }, "type")).toEqual({ key: "type", dir: "asc" })
  })

  it("parses only valid stored prefs", () => {
    expect(parsePrefs(JSON.stringify({ view: "details", sort: { key: "size", dir: "desc" } }))).toEqual({ view: "details", sort: { key: "size", dir: "desc" } })
    expect(parsePrefs(JSON.stringify({ view: "huge", sort: { key: "owner", dir: "up" } }))).toEqual({})
    expect(parsePrefs("not json")).toEqual({})
    expect(parsePrefs(null)).toEqual({})
  })
})

describe("useExplorerStore", () => {
  beforeEach(() => {
    window.localStorage.clear()
    useExplorerStore.setState({ view: "tiles", sort: { key: "name", dir: "asc" }, selection: EMPTY_SELECTION, clipboard: null })
  })

  it("persists view and sort to localStorage and loads them back", () => {
    useExplorerStore.getState().setView("details")
    useExplorerStore.getState().setSort("modifiedAt")
    useExplorerStore.setState({ view: "tiles", sort: { key: "name", dir: "asc" } })
    useExplorerStore.getState().loadPrefs()
    expect(useExplorerStore.getState().view).toBe("details")
    expect(useExplorerStore.getState().sort).toEqual({ key: "modifiedAt", dir: "desc" })
  })

  it("clears selection and rename when the location changes", () => {
    const s = useExplorerStore.getState()
    s.select("a", {}, ORDER)
    s.setRenaming("a")
    s.trackLocation("/drive/x")
    expect(useExplorerStore.getState().selection.ids.size).toBe(0)
    expect(useExplorerStore.getState().renamingId).toBeNull()
  })
})
