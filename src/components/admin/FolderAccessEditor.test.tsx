// Purpose: Team → Folder access — loads grants, edits can-edit, removes a folder and saves exactly that list (prd F24).
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { API } from "@/lib/api-routes"
import { FolderAccessEditor, type FolderGrant } from "./FolderAccessEditor"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const USER = "33333333-3333-4333-8333-333333333333"
const GRANTS: FolderGrant[] = [
  { folderId: "f1", name: "Ready", path: "/Social Content/Ready", driveId: "d1", driveLabel: "Marketing", canEdit: false },
  { folderId: "f2", name: "Invoices", path: "/Invoices", driveId: "d1", driveLabel: "Marketing", canEdit: true },
]

function envelope(data: unknown) {
  return { json: () => Promise.resolve({ success: true, data, error: null, meta: null }) }
}

describe("FolderAccessEditor", () => {
  it("toggles can-edit, removes a folder and saves the resulting list", async () => {
    const calls: { method: string; body: unknown }[] = []
    global.fetch = vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ method, body })
      expect(url).toBe(API.adminUserFolderAccess(USER))
      return Promise.resolve(envelope(method === "PUT" ? [{ ...GRANTS[0], canEdit: true }] : GRANTS))
    }) as unknown as typeof fetch

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(<QueryClientProvider client={qc}><FolderAccessEditor userId={USER} /></QueryClientProvider>)

    expect(await screen.findByText("Ready")).toBeTruthy()
    expect(screen.getByText("Marketing · /Social Content/Ready")).toBeTruthy()
    fireEvent.click(screen.getByRole("checkbox", { name: "Can edit Ready" }))
    fireEvent.click(screen.getByRole("button", { name: "Remove access to Invoices" }))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(calls.find((c) => c.method === "PUT")?.body).toEqual([{ folderId: "f1", canEdit: true }]))
    await waitFor(() => expect(screen.queryByText("Invoices")).toBeNull())
  })
})
