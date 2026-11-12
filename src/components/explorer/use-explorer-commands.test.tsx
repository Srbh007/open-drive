import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { toast } from "sonner"
import { API } from "@/lib/api-routes"
import type { FileItem } from "@/lib/types"
import { EMPTY_SELECTION, useExplorerStore } from "./store"
import { useExplorerCommands, type CommandDeps } from "./use-explorer-commands"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const D1 = "11111111-1111-4111-8111-111111111111"
const D2 = "99999999-9999-4999-8999-999999999999"
const F = "22222222-2222-4222-8222-222222222222"

function item(id: string, over: Partial<FileItem> = {}): FileItem {
  return { id, driveAccountId: D1, name: `${id}.txt`, title: null, mimeType: "text/plain", isFolder: false, size: 1, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null, ...over }
}

type Call = { url: string; method: string; body: unknown }
let calls: Call[]

function setup(deps: Partial<CommandDeps> = {}) {
  const qc = new QueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const full: CommandDeps = { location: { driveId: D1, folderId: F, query: "" }, items: [item("a"), item("b")], canEdit: true, isAdmin: false, openViewer: vi.fn(), pickUpload: vi.fn(), ...deps }
  return renderHook(() => useExplorerCommands(full), { wrapper })
}

beforeEach(() => {
  calls = []
  useExplorerStore.setState({ selection: EMPTY_SELECTION, clipboard: null, renamingId: null })
  global.fetch = vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url, method: init?.method ?? "GET", body })
    const data = url === API.folders ? item("new", { isFolder: true, name: "New folder" }) : { ids: body?.ids ?? [] }
    return Promise.resolve({ json: () => Promise.resolve({ success: true, data, error: null, meta: null }) })
  }) as unknown as typeof fetch
})
afterEach(() => vi.clearAllMocks())

describe("useExplorerCommands", () => {
  it("cut then paste in the same Drive moves with one batch call", async () => {
    const { result } = setup()
    act(() => useExplorerStore.getState().select("a", {}, ["a", "b"]))
    act(() => result.current.run("cut"))
    expect(useExplorerStore.getState().clipboard).toEqual({ mode: "cut", ids: ["a"], driveId: D1 })
    act(() => result.current.run("paste"))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ url: API.filesBatch, method: "POST", body: { action: "move", ids: ["a"], targetFolderId: F } })
    await waitFor(() => expect(useExplorerStore.getState().clipboard).toBeNull())
  })

  it("refuses cross-Drive cut and copy paste with a message, without calling the API", async () => {
    const { result } = setup()
    act(() => useExplorerStore.getState().setClipboard({ mode: "cut", ids: ["x"], driveId: D2 }))
    act(() => result.current.run("paste"))
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Moving between Drives isn't supported yet"))
    act(() => useExplorerStore.getState().setClipboard({ mode: "copy", ids: ["x"], driveId: D2 }))
    act(() => result.current.run("paste"))
    await waitFor(() => expect(toast).toHaveBeenCalledWith("Copying between Drives isn't supported yet"))
    expect(calls).toHaveLength(0)
  })

  it("copy then paste in the same Drive copies and keeps the clipboard for another paste", async () => {
    const { result } = setup()
    act(() => useExplorerStore.getState().setClipboard({ mode: "copy", ids: ["a"], driveId: D1 }))
    act(() => result.current.run("paste"))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toEqual({ url: API.filesBatch, method: "POST", body: { action: "copy", ids: ["a"], targetFolderId: F } })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Copied 1 item"))
    expect(useExplorerStore.getState().clipboard).toEqual({ mode: "copy", ids: ["a"], driveId: D1 })
  })

  it("deletes to trash and offers Undo that restores", async () => {
    const { result } = setup()
    act(() => useExplorerStore.getState().select("b", {}, ["a", "b"]))
    act(() => result.current.run("delete"))
    await waitFor(() => expect(toast).toHaveBeenCalled())
    expect(calls[0]).toEqual({ url: API.filesBatch, method: "POST", body: { action: "trash", ids: ["b"] } })
    const options = vi.mocked(toast).mock.calls[0][1] as unknown as { action: { onClick: () => void } } // the Undo toast always passes an action
    act(() => options.action.onClick())
    await waitFor(() => expect(calls[1]).toEqual({ url: API.filesRestore, method: "POST", body: { ids: ["b"] } }))
  })

  it("creates a uniquely named folder and starts renaming it", async () => {
    const { result } = setup({ items: [item("f1", { isFolder: true, name: "New folder" })] })
    act(() => result.current.run("newFolder"))
    await waitFor(() => expect(useExplorerStore.getState().renamingId).toBe("new"))
    expect(calls[0].body).toEqual({ driveId: D1, parentId: F, name: "New folder (2)" })
  })

  it("renames through PATCH and skips unchanged names", async () => {
    const { result } = setup()
    await act(() => result.current.rename(item("a"), "a.txt"))
    expect(calls).toHaveLength(0)
    await act(() => result.current.rename(item("a"), " report.txt "))
    expect(calls[0]).toEqual({ url: API.file("a"), method: "PATCH", body: { name: "report.txt" } })
  })

  it("viewers get the reason instead of an API call", async () => {
    const { result } = setup({ canEdit: false })
    act(() => useExplorerStore.getState().select("a", {}, ["a", "b"]))
    act(() => result.current.run("delete"))
    expect(toast).toHaveBeenCalledWith("You can't edit this Drive")
    expect(calls).toHaveLength(0)
  })

  it("opens folders by navigating and files in the viewer", () => {
    const openViewer = vi.fn()
    const { result } = setup({ openViewer })
    act(() => result.current.run("open", item("dir", { isFolder: true })))
    expect(push).toHaveBeenCalledWith(`/drive/${D1}/dir`)
    act(() => result.current.run("open", item("a")))
    expect(openViewer).toHaveBeenCalled()
  })
})
