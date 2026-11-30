// Purpose: CustomFolderView loading placeholder, empty message and list (no empty role=grid before data / when empty).
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MSG } from "@/lib/messages"
import { CustomFolderView } from "./CustomFolderView"
import { customFolderKeys } from "./keys"

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/custom/f1", useSearchParams: () => new URLSearchParams() }))
vi.mock("./ZipMenuItem", () => ({ ZipButton: () => null }))
vi.mock("@/components/explorer/StatusBar", () => ({ StatusBar: () => null }))
// The real list is virtualised (renders no rows in jsdom); a stand-in grid keeps this test about the view's own branching.
vi.mock("@/components/explorer/views/ItemsView", () => ({
  ItemsView: ({ items }: { items: { id: string; name: string }[] }) => (
    <div role="grid">{items.map((f) => <div key={f.id} role="row">{f.name}</div>)}</div>
  ),
}))

const ID = "f1"
const DETAIL = { folder: { id: ID, name: "Trips", parentId: null, driveCount: 2 }, crumbs: [{ id: ID, name: "Trips" }], subfolders: [] }
const SORT = { key: "name", dir: "asc" } as const
const file = (id: string, name: string) => ({ id, name, isFolder: false })
const page = (data: unknown[], total: number) => ({ data, meta: { page: 1, limit: 100, total } })

function wrap(items?: ReturnType<typeof page>) {
  global.fetch = vi.fn(() => new Promise(() => {})) as unknown as typeof fetch
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  qc.setQueryData(customFolderKeys.detail(ID), DETAIL)
  if (items) qc.setQueryData(customFolderKeys.items(ID, SORT), { pages: [items], pageParams: [1] })
  return render(<QueryClientProvider client={qc}><CustomFolderView id={ID} /></QueryClientProvider>)
}

describe("CustomFolderView", () => {
  afterEach(() => cleanup())

  it("shows an aria-busy placeholder with sr-only loading text and no grid before items arrive", () => {
    const { container } = wrap()
    const busy = container.querySelector('[aria-busy="true"]') as HTMLElement
    expect(busy).toBeTruthy()
    const label = screen.getByText(MSG.loading)
    expect(busy.contains(label)).toBe(true)
    expect(label.className).toContain("sr-only")
    expect(screen.queryByRole("grid")).toBeNull()
  })

  it("shows the empty message and no grid when the first page total is 0", () => {
    const { container } = wrap(page([], 0))
    expect(screen.getByText(MSG.customFolderEmpty)).toBeTruthy()
    expect(screen.queryByRole("grid")).toBeNull()
    expect(container.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it("renders the list with the file names when items are present", () => {
    wrap(page([file("a", "beach.jpg"), file("b", "notes.txt")], 2))
    expect(screen.getByRole("grid")).toBeTruthy()
    expect(screen.getByText("beach.jpg")).toBeTruthy()
    expect(screen.getByText("notes.txt")).toBeTruthy()
    expect(screen.queryByText(MSG.customFolderEmpty)).toBeNull()
  })
})
