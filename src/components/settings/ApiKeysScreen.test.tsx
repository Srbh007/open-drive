import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { API } from "@/lib/api-routes"
import { ApiKeysScreen } from "./ApiKeysScreen"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))

const DRIVE = { id: "11111111-1111-4111-8111-111111111111", email: "m@x.com", label: "Marketing", color: "drive-1", status: "active", quotaUsed: 0, quotaTotal: null, lastSyncedAt: null, syncStatus: null }
const FOLDER = { id: "22222222-2222-4222-8222-222222222222", driveAccountId: DRIVE.id, name: "Social Content", title: null, mimeType: "application/vnd.google-apps.folder", isFolder: true, size: 0, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId: null }
const SECRET = "od_live_abcd1234_" + "f".repeat(64)

type Call = { url: string; method: string; body: unknown }

function envelope(data: unknown, meta: unknown = null) {
  return { json: () => Promise.resolve({ success: true, data, error: null, meta }) }
}

function mockApi(calls: Call[], keys: unknown[]) {
  return vi.fn((input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url: input, method, body })
    if (input === API.apiKeys && method === "GET") return Promise.resolve(envelope(keys))
    if (input === API.apiKeys && method === "POST") {
      const apiKey = { id: "k1", name: body.name, prefix: "od_live_abcd1234_…", scopes: body.scopes, folderIds: body.folderIds, folders: body.folderIds.map((id: string) => ({ id, name: "Social Content", path: "/Social Content" })), rateLimitPerMin: 120, createdAt: "2026-11-09T00:00:00Z", expiresAt: null, lastUsedAt: null }
      keys.push(apiKey)
      return Promise.resolve(envelope({ apiKey, secret: SECRET }))
    }
    if (input === API.drives) return Promise.resolve(envelope([DRIVE]))
    if (input.startsWith(API.driveItems(DRIVE.id))) return Promise.resolve(envelope([FOLDER], { page: 1, limit: 100, total: 1 }))
    if (input === API.folder(FOLDER.id)) return Promise.resolve(envelope({ id: FOLDER.id, name: FOLDER.name, path: "/Social Content", driveId: DRIVE.id, updatedAt: null }))
    return Promise.reject(new Error(`unexpected ${method} ${input}`))
  })
}

function renderScreen() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}><ApiKeysScreen /></QueryClientProvider>)
}

describe("ApiKeysScreen", () => {
  let calls: Call[]
  beforeEach(() => {
    calls = []
    vi.spyOn(window, "confirm").mockReturnValue(true)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("shows the empty state when there are no keys", async () => {
    global.fetch = mockApi(calls, []) as unknown as typeof fetch
    renderScreen()
    expect(await screen.findByText("No API keys yet. Create one to let another system use Open Drive.")).toBeTruthy()
  })

  it("creates a key with name, scopes and a folder, then shows the secret once", async () => {
    global.fetch = mockApi(calls, []) as unknown as typeof fetch
    renderScreen()
    fireEvent.click(await screen.findByRole("button", { name: /create key/i }))
    const dialog = await screen.findByRole("dialog")

    fireEvent.click(within(dialog).getByRole("button", { name: /create key/i }))
    expect(await within(dialog).findByRole("alert")).toBeTruthy() // name missing

    fireEvent.change(within(dialog).getByPlaceholderText("EG Automation"), { target: { value: "EG" } })
    fireEvent.click(within(dialog).getByLabelText(/links:create/))
    fireEvent.click(await within(dialog).findByRole("button", { name: /Marketing/ }))
    fireEvent.click(await within(dialog).findByLabelText("Choose Social Content"))
    fireEvent.change(within(dialog).getByRole("spinbutton"), { target: { value: "30" } })
    fireEvent.click(within(dialog).getByRole("button", { name: /create key/i }))

    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeTruthy())
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "EG", scopes: ["files:read", "links:create"], folderIds: [FOLDER.id], expiresInDays: 30 })

    expect(await screen.findByDisplayValue(SECRET)).toBeTruthy()
    expect(screen.getByText(/shown only once/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Done" }))
    await waitFor(() => expect(screen.queryByDisplayValue(SECRET)).toBeNull())
    expect(await screen.findByText("EG")).toBeTruthy()
    expect(await screen.findByText("/Social Content")).toBeTruthy()
  })

  it("revokes a key after confirming", async () => {
    const keys = [{ id: "k9", name: "Old", prefix: "od_live_zzzz_…", scopes: ["files:read"], folderIds: [FOLDER.id], folders: [{ id: FOLDER.id, name: "Social Content", path: "/Social Content" }], rateLimitPerMin: 120, createdAt: "2026-11-01T00:00:00Z", expiresAt: null, lastUsedAt: null }]
    const base = mockApi(calls, keys)
    global.fetch = vi.fn((input: string, init?: RequestInit) => {
      if (input === API.apiKey("k9") && init?.method === "DELETE") {
        calls.push({ url: input, method: "DELETE", body: undefined })
        keys.length = 0
        return Promise.resolve(envelope({ id: "k9" }))
      }
      return base(input, init)
    }) as unknown as typeof fetch
    renderScreen()
    fireEvent.click(await screen.findByRole("button", { name: "Revoke Old" }))
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true))
    expect(window.confirm).toHaveBeenCalled()
  })
})
