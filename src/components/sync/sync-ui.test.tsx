// Purpose: OD-138 sync UI — SyncButton request and toasts, DriveSyncStatus labels, useDrives polling while scanning.
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MSG } from "@/lib/messages"
import { API } from "@/lib/api-routes"
import type { DriveSummary } from "@/lib/types"
import { DriveSyncStatus, syncLabel } from "./DriveSyncStatus"
import { SyncButton } from "./SyncButton"

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const drive = (over: Partial<DriveSummary> = {}): DriveSummary => ({
  id: "d1", email: "a@x.com", label: "Marketing", color: "drive-1", status: "active", quotaUsed: 0, quotaTotal: null,
  lastSyncedAt: null, syncStatus: "ok", access: "drive", canEdit: true, inPool: true, isSyncing: false, syncError: false, ...over,
})
const envelope = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, meta: null }), { status: 200 })
const throttled = (message: string) => new Response(JSON.stringify({ success: false, data: null, error: { code: "RATE_LIMITED", message } }), { status: 429 })
const failure = () => new Response(JSON.stringify({ success: false, data: null, error: { code: "INTERNAL", message: "x" } }), { status: 500 })

let fetchMock: ReturnType<typeof vi.fn>
const wrap = (qc: QueryClient) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  }
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

beforeEach(() => {
  toast.mockReset()
  toast.success.mockReset()
  toast.error.mockReset()
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("SyncButton", () => {
  const setup = () => render(<SyncButton />, { wrapper: wrap(newClient()) })

  it("posts an empty body and says how many Drives started", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === API.drivesSync ? envelope({ started: ["a", "b"], skipped: [] }) : envelope([drive()])))
    setup()
    fireEvent.click(screen.getByRole("button", { name: MSG.syncNowLabel }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(MSG.syncStarted(2)))
    const call = fetchMock.mock.calls.find(([url]) => url === API.drivesSync)!
    expect(call[1]).toMatchObject({ method: "POST", body: "{}" })
  })

  it("says everything is up to date when nothing started", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === API.drivesSync ? envelope({ started: [], skipped: ["a"] }) : envelope([drive()])))
    setup()
    fireEvent.click(screen.getByRole("button", { name: MSG.syncNowLabel }))
    await waitFor(() => expect(toast).toHaveBeenCalledWith(MSG.syncNothingToDo))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("shows an error toast when the request fails", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === API.drivesSync ? failure() : envelope([drive()])))
    setup()
    fireEvent.click(screen.getByRole("button", { name: MSG.syncNowLabel }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(MSG.syncFailed))
  })
})

describe("SyncButton throttling", () => {
  const press = () => {
    render(<SyncButton />, { wrapper: wrap(newClient()) })
    fireEvent.click(screen.getByRole("button", { name: MSG.syncNowLabel }))
  }

  it("shows the server's message on a 429", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === API.drivesSync ? throttled("Wait 40 seconds.") : envelope([drive()])))
    press()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Wait 40 seconds."))
    expect(toast.error).not.toHaveBeenCalledWith(MSG.syncFailed)
  })

  it("falls back to the throttled message when a 429 has no text", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === API.drivesSync ? throttled("") : envelope([drive()])))
    press()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(MSG.syncThrottled))
  })

  it("enables the button again after the request ends", async () => {
    fetchMock.mockImplementation(async (url: string) => (url === API.drivesSync ? throttled("later") : envelope([drive()])))
    press()
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole("button", { name: MSG.syncNowLabel }) as HTMLButtonElement).disabled).toBe(false))
  })
})

describe("DriveSyncStatus", () => {
  it("labels scanning, failed and up to date (a scan wins over an old error)", () => {
    expect(syncLabel({ isSyncing: true, syncError: true })).toBe(MSG.syncStatusScanning)
    expect(syncLabel({ isSyncing: false, syncError: true })).toBe(MSG.syncStatusError)
    expect(syncLabel({ isSyncing: false, syncError: false })).toBe(MSG.syncStatusSynced)
    expect(syncLabel({})).toBe(MSG.syncStatusSynced)
  })

  it("renders the badge and 'never synced' text after mount", async () => {
    const view = render(<DriveSyncStatus drive={drive({ isSyncing: true })} />)
    expect(screen.getByText(MSG.syncStatusScanning)).toBeTruthy()
    await waitFor(() => expect(view.container.textContent).toContain(MSG.syncNever))
    cleanup()
    render(<DriveSyncStatus drive={drive({ syncError: true })} />)
    expect(screen.getByText(MSG.syncStatusError)).toBeTruthy()
    cleanup()
    render(<DriveSyncStatus drive={drive()} />)
    expect(screen.getByText(MSG.syncStatusSynced)).toBeTruthy()
  })

  it("formats 'last synced' only after mount (empty during the server render)", async () => {
    const { renderToString } = await import("react-dom/server")
    const html = renderToString(<DriveSyncStatus drive={drive({ lastSyncedAt: "2026-11-30T10:00:00Z" })} />)
    expect(html).not.toContain("Last synced")
    expect(html).not.toContain(MSG.syncNever)
    const view = render(<DriveSyncStatus drive={drive({ lastSyncedAt: "2026-11-30T10:00:00Z" })} />)
    await waitFor(() => expect(view.container.textContent).toMatch(/Last synced .*2026|Last synced .*Nov/))
  })
})
