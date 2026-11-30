// Purpose: TanStack Query keys for custom folders (OD-137), shared by the client hooks and the /custom page's server prefetch.
import type { SortDir, SortKey } from "@/lib/types"

export const customFolderKeys = {
  all: ["custom-folders"] as const,
  list: ["custom-folders", "list"] as const,
  detail: (id: string) => ["custom-folders", "detail", id] as const,
  items: (id: string, sort: { key: SortKey; dir: SortDir }) => ["custom-folders", "items", id, sort.key, sort.dir] as const,
}

/** The listing's default order (the explorer store's default sort), used for the server prefetch. */
export const DEFAULT_CUSTOM_SORT = { key: "name", dir: "asc" } as const satisfies { key: SortKey; dir: SortDir }

/** Files per page in a custom folder (the API maximum, like the explorer). */
export const CUSTOM_PAGE_SIZE = 100
