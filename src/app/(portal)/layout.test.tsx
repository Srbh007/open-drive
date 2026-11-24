// @vitest-environment node
// Purpose: portal layout prefetch — ['me'] carries signedInWithGoogle from the page session, as GET /me does.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ReactElement } from "react"
import { createTestDb, lazyDb, type TestDb } from "@/test/db"
import { seed, type Seed } from "@/test/fixtures"
import { SHELL_QUERY_KEYS } from "@/lib/shell-query-keys"

let db: TestDb
vi.mock("@/server/db", () => ({ db: lazyDb(() => db) }))
const mocks = vi.hoisted(() => ({ getPageSession: vi.fn() }))
vi.mock("@/server/page-session", () => ({ getPageSession: mocks.getPageSession }))
vi.mock("@/components/Providers", () => ({ Providers: () => null }))
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }))
vi.mock("@/components/explorer/ExplorerShell", () => ({ ExplorerShell: () => null }))

const { default: PortalLayout } = await import("./layout")

type Dehydrated = { queries: { queryKey: unknown[]; state: { data: unknown } }[] }

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
})

async function meFor(signIn: { via: string; viaAt: number }) {
  mocks.getPageSession.mockResolvedValue({ user: s.owner, signIn })
  const root = (await PortalLayout({ children: null })) as ReactElement<{ children: ReactElement<{ state: Dehydrated }>[] | ReactElement<{ state: Dehydrated }> }>
  const kids = ([] as ReactElement<{ state?: Dehydrated }>[]).concat(root.props.children as never)
  const state = kids.find((k) => k?.props?.state)!.props.state as Dehydrated
  return state.queries.find((q) => JSON.stringify(q.queryKey) === JSON.stringify(SHELL_QUERY_KEYS.me))?.state.data as { signedInWithGoogle: boolean }
}

describe("PortalLayout prefetch", () => {
  it("prefetched me has signedInWithGoogle true for a recent Google sign-in", async () => {
    expect((await meFor({ via: "google", viaAt: Date.now() })).signedInWithGoogle).toBe(true)
  })

  it("false for a stale Google sign-in", async () => {
    expect((await meFor({ via: "google", viaAt: Date.now() - 16 * 60_000 })).signedInWithGoogle).toBe(false)
  })
})
