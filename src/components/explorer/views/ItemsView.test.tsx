import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { FileItem } from "@/lib/types"
import { EMPTY_SELECTION, useExplorerStore } from "../store"
import { ItemsView } from "./ItemsView"

// jsdom has no layout, so render every virtual row.
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: (o: { count: number; estimateSize: () => number }) => ({
    getVirtualItems: () => Array.from({ length: o.count }, (_, i) => ({ index: i, key: i, start: i * o.estimateSize() })),
    getTotalSize: () => o.count * o.estimateSize(),
    measure: () => undefined,
    scrollToIndex: () => undefined,
  }),
}))

window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver

function item(id: string, over: Partial<FileItem> = {}): FileItem {
  return { id, driveAccountId: "d1", name: `${id}.zip`, title: null, mimeType: "application/zip", isFolder: false, size: 441 * 1024, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null, ...over }
}

const ITEMS = [item("folder", { isFolder: true, name: "Inbox", mimeType: "application/vnd.google-apps.folder" }), item("a"), item("b"), item("c")]

function renderView(over: Partial<React.ComponentProps<typeof ItemsView>> = {}) {
  const onOpen = vi.fn()
  render(<QueryClientProvider client={new QueryClient()}><ItemsView items={ITEMS} drives={[]} view="details" isLoading={false} error={null} onRetry={vi.fn()} onOpen={onOpen} empty={<p>This folder is empty</p>} label="Inbox" {...over} /></QueryClientProvider>)
  return onOpen
}

const cell = (name: string) => screen.getByRole("gridcell", { name })

describe("ItemsView", () => {
  beforeEach(() => useExplorerStore.setState({ selection: EMPTY_SELECTION, clipboard: null, renamingId: null }))
  afterEach(cleanup)

  it("renders tiles with the type and size lines", () => {
    renderView({ view: "tiles" })
    expect(cell("a.zip").textContent).toContain("ZIP archive")
    expect(cell("a.zip").textContent).toContain("441 KB")
    expect(cell("Inbox").textContent).toContain("File folder")
  })

  it("click, Ctrl+click and Shift+click select like Explorer; aria-selected follows", () => {
    renderView()
    fireEvent.click(cell("a.zip"))
    expect(cell("a.zip").getAttribute("aria-selected")).toBe("true")
    fireEvent.click(cell("c.zip"), { ctrlKey: true })
    expect([...useExplorerStore.getState().selection.ids].sort()).toEqual(["a", "c"])
    fireEvent.click(cell("b.zip"), { shiftKey: true }) // range from the last Ctrl+clicked anchor (c)
    expect([...useExplorerStore.getState().selection.ids].sort()).toEqual(["b", "c"])
  })

  it("arrow keys move the roving focus and selection; double-click opens", () => {
    const onOpen = renderView()
    fireEvent.click(cell("a.zip"))
    fireEvent.keyDown(cell("a.zip"), { key: "ArrowDown" })
    expect(useExplorerStore.getState().selection.focus).toBe("b")
    expect(cell("b.zip").getAttribute("tabindex")).toBe("0")
    expect(cell("a.zip").getAttribute("tabindex")).toBe("-1")
    fireEvent.keyDown(cell("b.zip"), { key: "ArrowDown", shiftKey: true })
    expect([...useExplorerStore.getState().selection.ids].sort()).toEqual(["b", "c"])
    fireEvent.doubleClick(cell("Inbox"))
    expect(onOpen).toHaveBeenCalledWith(ITEMS[0])
  })

  it("marks cut items and shows the rename box", () => {
    useExplorerStore.setState({ clipboard: { mode: "cut", ids: ["b"], driveId: "d1" }, renamingId: "c" })
    renderView()
    expect(cell("b.zip").getAttribute("data-cut")).toBe("true")
    expect(screen.getByLabelText("New name")).toBeTruthy()
  })

  it("shows the empty state, the loading skeleton and the error banner", () => {
    renderView({ items: [] })
    expect(screen.getByText("This folder is empty")).toBeTruthy()
    cleanup()
    renderView({ items: [], isLoading: true })
    expect(screen.getByRole("grid").getAttribute("aria-busy")).toBe("true")
    cleanup()
    const onRetry = vi.fn()
    renderView({ items: [], error: "Couldn't load this folder.", onRetry })
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(onRetry).toHaveBeenCalled()
  })
})
