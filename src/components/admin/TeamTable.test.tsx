// Purpose: TeamTable loading placeholder (aria-busy, sr-only text) and no reserved min height once loaded.
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { TeamTable } from "./TeamTable"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))

const ME = { id: "u1", email: "o@x.io", name: "Owner", image: null, role: "owner", status: "approved", teams: [] }
const USERS = [{ id: "u2", name: "Ann", email: "ann@x.io", image: null, status: "approved", role: "user", createdAt: "2026-01-01T00:00:00.000Z", teams: [] }]

function wrap(qc: QueryClient) {
  return render(<QueryClientProvider client={qc}><TeamTable /></QueryClientProvider>)
}

describe("TeamTable", () => {
  afterEach(() => cleanup())

  it("shows an aria-busy placeholder with sr-only loading text while loading", () => {
    global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(["me"], ME)
    const { container } = wrap(qc)
    const busy = container.querySelector('[aria-busy="true"]') as HTMLElement
    expect(busy).toBeTruthy()
    expect(busy.className).toContain("min-h-80")
    const label = screen.getByText("Loading…")
    expect(busy.contains(label)).toBe(true)
    expect(label.className).toContain("sr-only")
  })

  it("has no min-h-80 once loaded", () => {
    global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    qc.setQueryData(["me"], ME)
    qc.setQueryData(["admin-users"], USERS)
    const { container } = wrap(qc)
    expect(screen.getByText("Ann")).toBeTruthy()
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
    expect(container.querySelector(".min-h-80")).toBeNull()
  })
})
