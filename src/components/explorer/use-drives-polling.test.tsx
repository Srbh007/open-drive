// Purpose: OD-138 — useDrives polls every 5 s while a Drive is scanning, then stops. Own file: the sync-watch window is module state.
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { DriveSummary } from "@/lib/types"
import { SYNC_POLL_MS, useDrives } from "./use-explorer-data"

const drive = (over: Partial<DriveSummary> = {}): DriveSummary => ({
  id: "d1", email: "a@x.com", label: "Marketing", color: "drive-1", status: "active", quotaUsed: 0, quotaTotal: null,
  lastSyncedAt: null, syncStatus: "ok", access: "drive", canEdit: true, inPool: true, isSyncing: false, syncError: false, ...over,
})
const envelope = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, meta: null }), { status: 200 })
let fetchMock: ReturnType<typeof vi.fn>
const wrap = (qc: QueryClient) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  }
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("useDrives polling", () => {
  it("refetches every 5 s while a Drive is syncing and stops once none is", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let syncing = true
    fetchMock.mockImplementation(async () => envelope([drive({ isSyncing: syncing })]))
    const qc = newClient()
    const { result } = renderHook(() => useDrives(), { wrapper: wrap(qc) })
    await waitFor(() => expect(result.current.data?.[0].isSyncing).toBe(true))
    const calls = () => fetchMock.mock.calls.length
    expect(calls()).toBe(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS)
    })
    await waitFor(() => expect(calls()).toBe(2))

    syncing = false
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS)
    })
    await waitFor(() => expect(result.current.data?.[0].isSyncing).toBe(false))
    const settled = calls()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS * 4)
    })
    expect(calls()).toBe(settled)
  })

  it("polls every 5 s when the first data is already hydrated with a scanning Drive", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fetchMock.mockImplementation(async () => envelope([drive({ isSyncing: true, syncUpdatedAt: "2026-11-30T10:00:01.000Z" })]))
    const qc = newClient()
    // Server-prefetched data: it never passes queryFn, so the poll interval itself has to notice the scan.
    qc.setQueryData(["drives"], [drive({ isSyncing: true, syncUpdatedAt: "2026-11-30T10:00:00.000Z" })])
    renderHook(() => useDrives(), { wrapper: wrap(qc) })
    expect(fetchMock).toHaveBeenCalledTimes(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS + 100)
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS)
    })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it("does not poll when nothing is syncing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fetchMock.mockImplementation(async () => envelope([drive()]))
    const { result } = renderHook(() => useDrives(), { wrapper: wrap(newClient()) })
    await waitFor(() => expect(result.current.data).toBeTruthy())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS * 3)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
