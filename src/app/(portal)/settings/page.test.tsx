// Purpose: Settings page renders the Drive table from the shell cache (me + drives) without fetching them again.
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { SHELL_QUERY_KEYS } from "@/lib/shell-query-keys"
import SettingsPage from "./page"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("next/navigation", () => ({ usePathname: () => "/settings" }))
vi.mock("next-auth/react", () => ({ signOut: vi.fn() }))

const ME = { id: "u1", email: "a@x.io", name: "Ann", image: null, role: "user", status: "approved", teams: [], hasPassword: true }
const DRIVES = [{ id: "d1", label: "Marketing", color: "blue", quotaUsed: 2e9, quotaTotal: 15e9, status: "active" }]

describe("Settings page", () => {
  afterEach(() => cleanup())

  it("renders the drives table from the pre-seeded cache without fetching me or drives", () => {
    const fetchMock = vi.fn(() => new Promise(() => {}))
    global.fetch = fetchMock as unknown as typeof fetch
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(SHELL_QUERY_KEYS.me, ME)
    qc.setQueryData(SHELL_QUERY_KEYS.drives, DRIVES)
    render(<QueryClientProvider client={qc}><SettingsPage /></QueryClientProvider>)
    expect(screen.getByText("Marketing")).toBeTruthy()
    expect(screen.getByText("2.0 GB / 15.0 GB")).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
