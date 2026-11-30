// Purpose: TanStack Query hooks for custom folders (OD-137 D1): list, details, merged paged files, create/rename/remove.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import type { CustomFolder, CustomFolderDetail, LocatedFileItem } from "@/lib/types"
import type { Sort } from "@/components/explorer/use-explorer-data"
import { CUSTOM_PAGE_SIZE, customFolderKeys } from "./keys"

const STALE_MS = 30_000

export function useCustomFolders(enabled = true) {
  return useQuery({ queryKey: customFolderKeys.list, queryFn: () => api.get<CustomFolder[]>(API.customFolders), staleTime: STALE_MS, enabled })
}

export function useCustomFolder(id: string | null) {
  return useQuery({
    queryKey: customFolderKeys.detail(id ?? ""),
    queryFn: () => api.get<CustomFolderDetail>(API.customFolder(id ?? "")),
    staleTime: STALE_MS,
    enabled: Boolean(id),
  })
}

export function useCustomFolderItems(id: string | null, sort: Sort) {
  return useInfiniteQuery({
    queryKey: customFolderKeys.items(id ?? "", sort),
    enabled: Boolean(id),
    staleTime: STALE_MS,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.page<LocatedFileItem>(API.customFolderItems(id ?? ""), { page: pageParam, limit: CUSTOM_PAGE_SIZE, sort: sort.key, dir: sort.dir }),
    getNextPageParam: (last) => (last.meta.page * last.meta.limit < last.meta.total && last.data.length > 0 ? last.meta.page + 1 : undefined),
  })
}

/** Create, rename and remove; each refreshes every custom-folder query (the tree is small). */
export function useCustomFolderMutations() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: customFolderKeys.all })
  const create = useMutation({
    mutationFn: (input: { name: string; parentId?: string }) => api.post<CustomFolder>(API.customFolders, input),
    onSuccess: refresh,
  })
  const rename = useMutation({
    mutationFn: (input: { id: string; name: string }) => api.patch<CustomFolder>(API.customFolder(input.id), { name: input.name }),
    onSuccess: refresh,
  })
  const remove = useMutation({
    mutationFn: (id: string) => api.del<{ id: string }>(API.customFolder(id)),
    // The removed folder's own queries are dropped, not refetched (they would answer 404 while the page moves away).
    onSuccess: (_data, id) => qc.invalidateQueries({ queryKey: customFolderKeys.all, predicate: (q) => !q.queryKey.includes(id) }),
  })
  return { create, rename, remove }
}
