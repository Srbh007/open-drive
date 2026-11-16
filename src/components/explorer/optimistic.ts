// Purpose: optimistic cache edits for rename and "New folder" — the list changes before the server answers, and each
// edit can be undone from a snapshot. Placeholder rows use a `temp-` id and are never sent to the server.
import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query"
import type { FileItem } from "@/lib/types"

type Page = { data: FileItem[]; meta: { page: number; limit: number; total: number } }
type Pages = InfiniteData<Page>
export type Snapshot = [QueryKey, Pages | undefined][]

const TEMP_PREFIX = "temp-"
const FOLDER_MIME = "application/vnd.google-apps.folder"

export function isTempId(id: string): boolean {
  return id.startsWith(TEMP_PREFIX)
}

export function newTempId(): string {
  return `${TEMP_PREFIX}${crypto.randomUUID()}`
}

/** Every cached listing that can show the item: folder lists of the Drive, and search results. */
function listingFilters(driveId: string) {
  return [{ queryKey: ["items", driveId] }, { queryKey: ["search"] }]
}

function snapshot(qc: QueryClient, driveId: string): Snapshot {
  return listingFilters(driveId).flatMap((f) => qc.getQueriesData<Pages>(f))
}

export function restoreSnapshot(qc: QueryClient, snap: Snapshot): void {
  for (const [key, data] of snap) qc.setQueryData(key, data)
}

function mapPages(data: Pages | undefined, fn: (page: Page, index: number) => Page): Pages | undefined {
  return data?.pages ? { ...data, pages: data.pages.map(fn) } : data
}

async function editListings(qc: QueryClient, driveId: string, edit: (old: Pages | undefined, key: QueryKey) => Pages | undefined): Promise<Snapshot> {
  await Promise.all(listingFilters(driveId).map((f) => qc.cancelQueries(f)))
  const snap = snapshot(qc, driveId)
  for (const [key] of snap) qc.setQueryData<Pages | undefined>(key, (old) => edit(old, key))
  return snap
}

/** Shows the new name at once in every cached listing of the Drive; returns the snapshot to roll back to. */
export function optimisticRename(qc: QueryClient, file: FileItem, name: string): Promise<Snapshot> {
  return editListings(qc, file.driveAccountId, (old) =>
    mapPages(old, (page) => ({ ...page, data: page.data.map((f) => (f.id === file.id ? { ...f, name } : f)) })),
  )
}

export function placeholderFolder(driveId: string, parentId: string | null, name: string): FileItem {
  return { id: newTempId(), driveAccountId: driveId, name, title: null, mimeType: FOLDER_MIME, isFolder: true, size: 0, hasThumbnail: false, width: null, height: null, durationMs: null, modifiedAt: null, parentId }
}

/** The key of a folder listing is ["items", drive, folder|"root", sortKey, sortDir, foldersOnly]. */
function insertIndex(folders: readonly FileItem[], name: string, key: QueryKey): number {
  const [, , , sortKey, sortDir] = key
  if (sortKey !== "name") return 0
  const sign = sortDir === "desc" ? -1 : 1
  const at = folders.findIndex((f) => sign * f.name.localeCompare(name, undefined, { sensitivity: "base", numeric: true }) > 0)
  return at === -1 ? folders.length : at
}

/** Inserts the placeholder (folders sort first) into the first page of the open folder's cached listings. */
export function optimisticAddFolder(qc: QueryClient, temp: FileItem): Promise<Snapshot> {
  const folder = temp.parentId ?? "root"
  return editListings(qc, temp.driveAccountId, (old, key) => {
    if (key[0] !== "items" || key[2] !== folder) return old
    return mapPages(old, (page, i) => {
      if (i > 0) return page
      const folderCount = page.data.findIndex((f) => !f.isFolder)
      const folders = page.data.slice(0, folderCount === -1 ? page.data.length : folderCount)
      const at = insertIndex(folders, temp.name, key)
      return { ...page, data: [...page.data.slice(0, at), temp, ...page.data.slice(at)], meta: { ...page.meta, total: page.meta.total + 1 } }
    })
  })
}

/** Swaps the placeholder for the server's folder, or drops it when `real` is null. */
export function settleFolder(qc: QueryClient, temp: FileItem, real: FileItem | null): void {
  for (const [key, data] of qc.getQueriesData<Pages>({ queryKey: ["items", temp.driveAccountId] })) {
    if (!data?.pages.some((p) => p.data.some((f) => f.id === temp.id))) continue
    qc.setQueryData<Pages>(key, mapPages(data, (page) => {
      const rows = real ? page.data.map((f) => (f.id === temp.id ? real : f)) : page.data.filter((f) => f.id !== temp.id)
      return { ...page, data: rows, meta: real ? page.meta : { ...page.meta, total: Math.max(0, page.meta.total - 1) } }
    }))
  }
}
