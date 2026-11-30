// Purpose: usePlace crumbs on /custom/<id> read cached details only and never create a query.
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, renderHook } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { customFolderKeys } from "@/components/custom-folders/keys"
import { MSG } from "@/lib/messages"
import { usePlace } from "./use-place"

vi.mock("next/navigation", () => ({ usePathname: () => "/custom/f1", useSearchParams: () => new URLSearchParams() }))

const DETAIL = { folder: { id: "f1", name: "Trips", parentId: null, driveCount: 1 }, crumbs: [{ id: "f1", name: "Trips" }], subfolders: [] }

function setup(seed: boolean) {
  global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (seed) qc.setQueryData(customFolderKeys.detail("f1"), DETAIL)
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return { qc, ...renderHook(() => usePlace(), { wrapper }) }
}

describe("usePlace on /custom/<id>", () => {
  afterEach(() => cleanup())

  it("returns Custom folders › folder name from the cached detail", () => {
    const { result } = setup(true)
    expect(result.current.crumbs.map((c) => c.label)).toEqual([MSG.customFolders, "Trips"])
    expect(result.current.name).toBe("Trips")
    expect(result.current.upHref).toBe("/custom")
  })

  it("returns only Custom folders and creates no detail query without cached detail", () => {
    const { qc, result } = setup(false)
    expect(result.current.crumbs.map((c) => c.label)).toEqual([MSG.customFolders])
    const key = JSON.stringify(customFolderKeys.detail("f1"))
    expect(qc.getQueryCache().findAll().filter((q) => JSON.stringify(q.queryKey) === key)).toHaveLength(0)
  })
})
