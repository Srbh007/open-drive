import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { FileItem } from "@/lib/types"
import { CommandBar } from "./CommandBar"
import { commandStates } from "./commands"
import { ExplorerProvider, type ExplorerContextValue } from "./explorer-context"
import { StatusBar } from "./StatusBar"

vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn() }) }))

const file: FileItem = { id: "a", driveAccountId: "d1", name: "egpt.zip", title: null, mimeType: "application/zip", isFolder: false, size: 441 * 1024, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null }

function renderBar(canEdit: boolean, selected: FileItem[]) {
  const run = vi.fn()
  const states = commandStates({ inFolder: true, isSearch: false, selected, itemCount: 58, canEdit, isAdmin: false, clipboard: null })
  const value: ExplorerContextValue = { location: { driveId: "d1", folderId: null, query: "" }, items: [file], drives: [], total: 58, states, selected, run, rename: vi.fn() }
  // The Sync button reads the Drive list through TanStack Query; the fetch never answers so no state changes mid-test.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <ExplorerProvider value={value}>
        <CommandBar />
        <StatusBar total={58} selected={selected} />
      </ExplorerProvider>
    </QueryClientProvider>,
  )
  return run
}

describe("CommandBar", () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it("marks commands that don't apply as disabled and runs the ones that do", () => {
    const run = renderBar(true, [file])
    const rename = screen.getByRole("button", { name: "Rename" })
    expect(rename.getAttribute("aria-disabled")).toBe("false")
    fireEvent.click(rename)
    expect(run).toHaveBeenCalledWith("rename")
    expect(screen.getByRole("button", { name: "Paste" }).getAttribute("aria-disabled")).toBe("true")
  })

  it("explains why edit commands are off for viewers", () => {
    renderBar(false, [file])
    const del = screen.getByRole("button", { name: "Delete" })
    expect(del.getAttribute("aria-disabled")).toBe("true")
    expect(del.getAttribute("title")).toBe("You can't edit this Drive")
    expect(screen.getByRole("button", { name: "Copy" }).getAttribute("aria-disabled")).toBe("false")
  })

  it("shows the Windows status line", () => {
    renderBar(true, [file])
    expect(screen.getByRole("status").textContent).toContain("58 items")
    expect(screen.getByRole("status").textContent).toContain("1 item selected")
    expect(screen.getByRole("status").textContent).toContain("441 KB")
  })
})
