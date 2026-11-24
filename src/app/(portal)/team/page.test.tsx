// Purpose: /team server prefetch — admins and owners get teams and people in the dehydrated cache; others and failures get none.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ReactElement } from "react"

const mocks = vi.hoisted(() => ({
  getPageSession: vi.fn(),
  hasRole: vi.fn(),
  listTeams: vi.fn(),
  listUsers: vi.fn(),
}))

vi.mock("@/server/api/actor", () => ({ hasRole: mocks.hasRole }))
vi.mock("@/server/page-session", () => ({ getPageSession: mocks.getPageSession }))
vi.mock("@/server/services/teams", () => ({ listTeams: mocks.listTeams }))
vi.mock("@/server/services/users", () => ({ listUsers: mocks.listUsers }))
vi.mock("@/components/admin/TeamsPanel", () => ({ TeamsPanel: () => null }))
vi.mock("@/components/settings/SettingsFrame", () => ({ SettingsFrame: () => null }))
vi.mock("./team-table-slot", () => ({ TeamTableSlot: () => null }))

import TeamPage from "./page"

type Dehydrated = { queries: { queryKey: unknown[]; state: { data: unknown } }[] }

async function keysAndData() {
  const el = (await TeamPage()) as ReactElement<{ state: Dehydrated }>
  const queries = el.props.state.queries
  return { keys: queries.map((q) => JSON.stringify(q.queryKey)).sort(), queries }
}

describe("TeamPage prefetch", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getPageSession.mockResolvedValue({ user: { id: "u1", role: "admin" }, signIn: undefined })
    mocks.listTeams.mockResolvedValue([{ id: "t1", name: "Ops", createdAt: new Date("2026-01-01T00:00:00Z") }])
    mocks.listUsers.mockResolvedValue([{ id: "u2", email: "a@b.c" }])
  })

  it("prefetches teams and admin-users for an admin or owner, as plain JSON", async () => {
    mocks.hasRole.mockReturnValue(true)
    const { keys, queries } = await keysAndData()
    expect(keys).toEqual([JSON.stringify(["admin-users"]), JSON.stringify(["teams"])])
    const teams = queries.find((q) => q.queryKey[0] === "teams")?.state.data as { createdAt: string }[]
    expect(teams[0].createdAt).toBe("2026-01-01T00:00:00.000Z")
  })

  it("prefetches nothing for a plain user and never calls the services", async () => {
    mocks.hasRole.mockReturnValue(false)
    const { keys } = await keysAndData()
    expect(keys).toEqual([])
    expect(mocks.listTeams).not.toHaveBeenCalled()
    expect(mocks.listUsers).not.toHaveBeenCalled()
  })

  it("swallows a throwing service and still renders without data", async () => {
    mocks.hasRole.mockReturnValue(true)
    mocks.listTeams.mockRejectedValue(new Error("db down"))
    const { keys } = await keysAndData()
    expect(keys).toEqual([])
  })

  it("swallows a signed-out error", async () => {
    mocks.getPageSession.mockRejectedValue(new Error("unauthorized"))
    const { keys } = await keysAndData()
    expect(keys).toEqual([])
  })
})
