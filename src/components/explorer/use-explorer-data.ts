// Purpose: TanStack Query hooks for the explorer (cache times from architecture.md §8): me, drives, folder items, search, path.
import * as React from "react"
import { useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { SHELL_QUERY_KEYS } from "@/lib/shell-query-keys"
import { isTempId } from "./optimistic"
import type { CurrentUser, DriveSummary, FileItem, SortDir, SortKey } from "@/lib/types"
import { backgroundLoadingAllowed } from "@/lib/prefetch-file"
import { whenIdle } from "@/lib/idle"

export const PAGE_SIZE = 100

export const queryKeys = {
  me: SHELL_QUERY_KEYS.me,
  drives: SHELL_QUERY_KEYS.drives,
  itemsOfDrive: (driveId: string) => ["items", driveId] as const,
  items: (driveId: string, folderId: string | null, sort: { key: SortKey; dir: SortDir }, foldersOnly = false) =>
    ["items", driveId, folderId ?? "root", sort.key, sort.dir, foldersOnly] as const,
  search: (q: string, driveId: string | null) => ["search", q, driveId ?? "all"] as const,
  file: (id: string) => ["file", id] as const,
  chain: (id: string) => ["chain", id] as const,
}

export function isAdminRole(role: CurrentUser["role"] | undefined): boolean {
  return role === "admin" || role === "owner"
}

export function isOwnerRole(role: CurrentUser["role"] | undefined): boolean {
  return role === "owner"
}

export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: () => api.get<CurrentUser>(API.me), staleTime: 5 * 60_000 })
}

/**
 * OD-138 polling of the Drive list: every 5 s for a minute after "Sync" is pressed and for the first minute of a scan,
 * then every 15 s; it stops when no Drive's sync state changed for 10 minutes (a stuck scan must not poll forever)
 * and starts again on the next Sync click or when the window gets focus.
 */
export const SYNC_POLL_MS = 5_000
export const SYNC_SLOW_POLL_MS = 15_000
export const SYNC_WATCH_MS = 60_000
export const SYNC_STALL_MS = 10 * 60_000
const sync = { watchUntil: 0, syncingSince: null as number | null, lastChangeAt: 0, signature: "", lastFocusAt: 0 }

/** Called by the Sync button: keep polling for a minute even before the server reports a scan. */
export function watchSync(): void {
  sync.watchUntil = Date.now() + SYNC_WATCH_MS
  sync.lastChangeAt = Date.now()
}

/** Remembers when any Drive's sync state last changed (the stall timer). */
function noteSyncState(drives: DriveSummary[]): void {
  const signature = drives.map((d) => `${d.id}:${d.isSyncing ? 1 : 0}:${d.syncStatus ?? ""}:${d.syncUpdatedAt ?? ""}`).join(",")
  if (signature !== sync.signature) {
    sync.signature = signature
    sync.lastChangeAt = Date.now()
  }
}

function syncPollInterval(drives: DriveSummary[] | undefined): number | false {
  const now = Date.now()
  if (now < sync.watchUntil) return SYNC_POLL_MS
  if (!drives?.some((d) => d.isSyncing)) {
    sync.syncingSince = null
    return false
  }
  sync.syncingSince ??= now
  // Server-prefetched (hydrated) data never passes queryFn, so note it here too; a no-op when nothing changed.
  noteSyncState(drives)
  if (now - sync.lastChangeAt > SYNC_STALL_MS) return false
  return now - sync.syncingSince < SYNC_WATCH_MS ? SYNC_POLL_MS : SYNC_SLOW_POLL_MS
}

/** Window focus restarts a stalled poll; every user of the Drives listens, so one focus is handled once (1 s guard). */
function resumeSyncOnFocus(qc: QueryClient): void {
  const now = Date.now()
  if (now - sync.lastFocusAt < 1000) return
  sync.lastFocusAt = now
  sync.lastChangeAt = now
  if (qc.getQueryData<DriveSummary[]>(queryKeys.drives)?.some((d) => d.isSyncing)) void qc.invalidateQueries({ queryKey: queryKeys.drives })
}

function useResumeSyncOnFocus(qc: QueryClient): void {
  React.useEffect(() => {
    const onFocus = () => resumeSyncOnFocus(qc)
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [qc])
}

export function useDrives() {
  const qc = useQueryClient()
  useResumeSyncOnFocus(qc)
  return useQuery({
    queryKey: queryKeys.drives,
    queryFn: async () => {
      const before = qc.getQueryData<DriveSummary[]>(queryKeys.drives)
      const drives = await api.get<DriveSummary[]>(API.drives)
      noteSyncState(drives)
      // A Drive that just finished scanning has new files: refresh folder lists and Home so they show without a reload.
      const finished = drives.some((d) => !d.isSyncing && before?.some((b) => b.id === d.id && b.isSyncing))
      if (finished) for (const key of [["items"], ["dashboard"]]) void qc.invalidateQueries({ queryKey: key })
      return drives
    },
    staleTime: 60_000,
    refetchInterval: (query) => syncPollInterval(query.state.data),
  })
}

/** Folders seen in a listing are cached as file details so the address bar can build the path without extra calls. */
function seedFolders(qc: QueryClient, items: FileItem[]): void {
  for (const item of items) if (item.isFolder) qc.setQueryData(queryKeys.file(item.id), item)
}

type Page = { data: FileItem[]; meta: { page: number; limit: number; total: number } }

function nextPage(last: Page): number | undefined {
  return last.meta.page * last.meta.limit < last.meta.total && last.data.length > 0 ? last.meta.page + 1 : undefined
}

export type Sort = { key: SortKey; dir: SortDir }
const ITEMS_STALE_MS = 30_000

function itemsQuery(qc: QueryClient, driveId: string, folderId: string | null, sort: Sort, foldersOnly: boolean) {
  return {
    queryKey: queryKeys.items(driveId, folderId, sort, foldersOnly),
    staleTime: ITEMS_STALE_MS,
    initialPageParam: 1,
    queryFn: async ({ pageParam }: { pageParam: number }) => {
      const page = await api.page<FileItem>(API.driveItems(driveId), {
        parent: folderId ?? undefined,
        page: pageParam,
        limit: PAGE_SIZE,
        sort: sort.key,
        dir: sort.dir,
        foldersOnly: foldersOnly ? "true" : undefined,
      })
      seedFolders(qc, page.data)
      return page
    },
    getNextPageParam: nextPage,
  }
}

export function useFolderItems(driveId: string | null, folderId: string | null, sort: Sort, opts: { foldersOnly?: boolean; enabled?: boolean } = {}) {
  const qc = useQueryClient()
  return useInfiniteQuery({ ...itemsQuery(qc, driveId ?? "", folderId, sort, opts.foldersOnly ?? false), enabled: Boolean(driveId) && (opts.enabled ?? true) })
}

/**
 * Loads a folder's first page in the background (hover, link hover, idle look-ahead), so opening it shows instantly
 * (prd F27). Fresh data (under 30 s) is not fetched again, so calling it often is cheap.
 */
export function usePrefetchFolder() {
  const qc = useQueryClient()
  return React.useCallback(
    (driveId: string, folderId: string | null, sort: Sort) => qc.prefetchInfiniteQuery(itemsQuery(qc, driveId, folderId, sort, false)),
    [qc],
  )
}

/** How many sub-folders of the open folder are loaded ahead while the browser is idle. */
export const LOOKAHEAD_FOLDERS = 8

/**
 * When a folder has loaded, quietly loads the first page of its first sub-folders (two at a time, when the
 * browser is idle, never on data-saver), so the next double-click is instant even without hovering first.
 */
export function useLookaheadFolders(items: readonly FileItem[], sort: Sort, enabled: boolean) {
  const prefetch = usePrefetchFolder()
  const folderKey = items.filter((i) => i.isFolder && !isTempId(i.id)).slice(0, LOOKAHEAD_FOLDERS).map((i) => `${i.driveAccountId}/${i.id}`).join(",")
  React.useEffect(() => {
    if (!enabled || !folderKey || !backgroundLoadingAllowed()) return
    let cancelled = false
    const targets = folderKey.split(",").map((k) => k.split("/") as [string, string])
    const worker = async () => {
      for (let next = targets.shift(); next && !cancelled; next = targets.shift()) {
        await prefetch(next[0], next[1], sort).catch(() => undefined)
      }
    }
    const cancelIdle = whenIdle(() => { if (!cancelled) void Promise.all([worker(), worker()]) })
    return () => {
      cancelled = true
      cancelIdle()
    }
  }, [folderKey, sort, enabled, prefetch])
}

export function useSearch(q: string, driveId: string | null) {
  return useInfiniteQuery({
    queryKey: queryKeys.search(q, driveId),
    enabled: q.length > 0,
    staleTime: 10_000,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.page<FileItem>(API.search, { q, drive: driveId ?? undefined, page: pageParam, limit: PAGE_SIZE }),
    getNextPageParam: nextPage,
  })
}

export type Crumb = { id: string; name: string }

export type FolderPath = { crumbs: Crumb[]; canEdit: boolean }

/**
 * Folder path top→current in one request (GET /files/:id/path), plus whether the user may edit there.
 * For people with folder grants only, crumbs start at their granted folder (prd F24).
 */
export function useFolderChain(folderId: string | null) {
  return useQuery({
    queryKey: queryKeys.chain(folderId ?? ""),
    enabled: Boolean(folderId),
    staleTime: 60_000,
    queryFn: () => api.get<FolderPath>(API.filePath(folderId ?? "")),
  })
}
