"use client"
// Purpose: the virtualised items grid for every view mode — selection, roving focus, inline rename, infinite paging,
// plus the loading skeleton, empty state and error banner (design.md §3 ItemsView, §5 a11y).
import { useLookaheadFolders, useMe, usePrefetchFolder } from "../use-explorer-data"
import { preloadPreview, prefetchFile } from "@/lib/prefetch-file"
import * as React from "react"
import { useVirtualizer } from "@tanstack/react-virtual"
import { AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { MSG } from "@/lib/messages"
import type { DriveSummary, FileItem, SortDir as FileSortDir, SortKey as FileSortKey, ViewMode } from "@/lib/types"
import { isTempId } from "../optimistic"
import { useExplorerStore } from "../store"
import { COARSE_QUERY, NARROW_QUERY, useElementWidth, useHydrated, useMediaQuery } from "../use-media"
import { DetailsHeader } from "./DetailsHeader"
import { ItemCell } from "./ItemCell"
import { columnCount, effectiveLayout, type ViewLayout } from "./layout"
import { useGridHandlers } from "./use-grid-handlers"

export type ItemsViewProps = {
  items: readonly FileItem[]
  drives: readonly DriveSummary[]
  view?: ViewMode
  isLoading: boolean
  error: string | null
  onRetry: () => void
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  fetchNextPage?: () => void
  onOpen: (item: FileItem) => void
  onRename?: (item: FileItem, name: string) => void
  empty: React.ReactNode
  label: string
  onContextMenu?: (e: React.MouseEvent, item: FileItem | null) => void
}

const GRID_PADDING = 16

function Skeleton({ layout, columns }: { layout: ViewLayout; columns: number }) {
  const size = Math.min(layout.icon, layout.cellH - 8)
  return (
    <div aria-hidden className="grid gap-1 p-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {Array.from({ length: Math.max(columns * 4, 8) }, (_, i) => (
        <div key={i} className="flex animate-pulse items-center gap-3 rounded-sm px-2" style={{ height: layout.cellH }}>
          <div className="shrink-0 rounded-sm bg-muted" style={{ width: size, height: size }} />
          {layout.kind !== "icon" && layout.kind !== "gallery" && <div className="h-3 flex-1 rounded-sm bg-muted" />}
        </div>
      ))}
    </div>
  )
}

function ErrorBanner({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="m-3 flex items-center gap-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-foreground">
      <AlertTriangle className="h-4 w-4 shrink-0 text-danger" aria-hidden />
      <span className="flex-1">{message}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>{MSG.retry}</Button>
    </div>
  )
}

/** How long the pointer must rest on a file before its bytes start loading (passing over it costs nothing). */
export const HOVER_INTENT_MS = 150

/**
 * Hovering a folder loads its first page; resting on a file for 150 ms loads its preview image and (small files)
 * its bytes — passing over files on the way somewhere else starts nothing. Background work the next click finds
 * ready (prd F27); prefetch-file.ts caps how much runs at once.
 */
function useHoverPrefetch(itemById: Map<string, FileItem>, sort: { key: FileSortKey; dir: FileSortDir }, userId: string | undefined) {
  const prefetchFolder = usePrefetchFolder()
  const pending = React.useRef<{ item: FileItem; timer: number } | null>(null)
  const clearPending = React.useCallback(() => {
    if (pending.current) window.clearTimeout(pending.current.timer)
    pending.current = null
  }, [])
  React.useEffect(() => clearPending, [clearPending])
  return React.useCallback((e: React.MouseEvent) => {
    const id = e.target instanceof Element ? e.target.closest("[data-item-id]")?.getAttribute("data-item-id") : null
    const item = id ? itemById.get(id) : undefined
    if (pending.current?.item.id === item?.id) return
    clearPending()
    if (!item || isTempId(item.id)) return
    if (item.isFolder) {
      void prefetchFolder(item.driveAccountId, item.id, sort).catch(() => undefined)
      return
    }
    pending.current = {
      item,
      timer: window.setTimeout(() => {
        preloadPreview(item)
        prefetchFile(item, userId)
      }, HOVER_INTENT_MS),
    }
  }, [itemById, prefetchFolder, sort, userId, clearPending])
}

const INITIAL_RECT = { width: 0, height: 720 }

/** Width-aware layout for the current view; also returns the scroll element ref used by the virtualiser. */
function useGridLayout(view: ViewMode) {
  const narrow = useMediaQuery(NARROW_QUERY)
  const coarse = useMediaQuery(COARSE_QUERY)
  const layout = effectiveLayout(view, { narrow, coarse })
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const [widthRef, width] = useElementWidth<HTMLDivElement>()
  const setScrollEl = React.useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el
    widthRef(el)
  }, [widthRef])
  return { layout, scrollRef, setScrollEl, columns: columnCount(layout, width - GRID_PADDING) }
}

export function ItemsView(props: ItemsViewProps) {
  const { items, drives, isLoading, error, hasNextPage, isFetchingNextPage, fetchNextPage, onRename } = props
  const storeView = useExplorerStore((s) => s.view)
  const view = props.view ?? storeView
  const selection = useExplorerStore((s) => s.selection)
  const clipboard = useExplorerStore((s) => s.clipboard)
  const renamingId = useExplorerStore((s) => s.renamingId)
  const { layout, scrollRef, setScrollEl, columns } = useGridLayout(view)
  const hydrated = useHydrated()
  const rows = Math.ceil(items.length / columns)
  const order = React.useMemo(() => items.map((f) => f.id), [items])
  const driveById = React.useMemo(() => new Map(drives.map((d) => [d.id, d])), [drives])
  const itemById = React.useMemo(() => new Map(items.map((f) => [f.id, f])), [items])
  const sort = useExplorerStore((s) => s.sort)
  const userId = useMe().data?.id
  const onMouseOver = useHoverPrefetch(itemById, sort, userId)
  useLookaheadFolders(items, sort, !isLoading && !error)
  // The selected file (click or arrow keys) starts loading too, so Enter opens it instantly.
  const selectedFile = selection.ids.size === 1 ? itemById.get([...selection.ids][0]) : undefined
  React.useEffect(() => {
    if (!selectedFile || selectedFile.isFolder) return
    preloadPreview(selectedFile)
    prefetchFile(selectedFile, userId)
  }, [selectedFile, userId])
  const cutIds = React.useMemo(() => new Set(clipboard?.mode === "cut" ? clipboard.ids : []), [clipboard])
  const focusId = selection.focus && order.includes(selection.focus) ? selection.focus : order[0] ?? null

  // One-column layouts (details, narrow tiles) get a starting size, so the first rows are in the server HTML of prefetched pages (Home's
  // Recent list was LCP only after JS ran); grids keep 0 because their column count needs the measured width (no shift).
  const initialRect = layout.cellW === 0 ? INITIAL_RECT : undefined
  const virtualizer = useVirtualizer({ count: rows, getScrollElement: () => scrollRef.current, estimateSize: () => layout.cellH + 4, overscan: 8, initialRect }) // extra rows keep thumbnails ready while scrolling
  React.useEffect(() => virtualizer.measure(), [layout.cellH, columns, virtualizer])
  const virtualRows = virtualizer.getVirtualItems()
  const lastRow = virtualRows.at(-1)?.index ?? -1
  // One request per list length: if a page fails, it is not retried in a loop on every render;
  // the next attempt happens when the list changes or the user presses Retry.
  const requestedAt = React.useRef(-1)
  React.useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || lastRow < rows - 3 || requestedAt.current === rows) return
    requestedAt.current = rows
    fetchNextPage?.()
  }, [lastRow, rows, hasNextPage, isFetchingNextPage, fetchNextPage])

  const handlers = useGridHandlers({ items, order, columns, focusId, scrollToRow: (r) => virtualizer.scrollToIndex(r), onOpen: props.onOpen, onContextMenu: props.onContextMenu })
  const onRenameDone = React.useCallback((item: FileItem, name: string | null) => {
    if (name === null) useExplorerStore.getState().setRenaming(null)
    else onRename?.(item, name)
  }, [onRename])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {view === "details" && <DetailsHeader />}
      {error && <ErrorBanner message={error} onRetry={props.onRetry} />}
      <div ref={setScrollEl} role="grid" aria-label={props.label} aria-multiselectable="true" aria-rowcount={rows} aria-busy={isLoading} className="od-scroll relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden" onMouseOver={onMouseOver} {...handlers}>
        {isLoading && items.length === 0 && hydrated && <Skeleton layout={layout} columns={columns} />}
        {!isLoading && !error && items.length === 0 && props.empty}
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualRows.map((row) => (
            <div key={row.key} role="row" aria-rowindex={row.index + 1} className="absolute left-2 right-2 grid gap-1" style={{ top: 0, transform: `translateY(${row.start}px)`, height: layout.cellH, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {items.slice(row.index * columns, (row.index + 1) * columns).map((item) => (
                <ItemCell
                  key={item.id}
                  item={item}
                  layout={layout}
                  drive={driveById.get(item.driveAccountId)}
                  selected={selection.ids.has(item.id)}
                  focused={item.id === focusId}
                  isCut={cutIds.has(item.id)}
                  renaming={renamingId === item.id}
                  onRenameDone={onRenameDone}
                />
              ))}
            </div>
          ))}
        </div>
        {isFetchingNextPage && <div className="px-4 py-2 text-xs text-muted-foreground" role="status">Loading more…</div>}
      </div>
    </div>
  )
}
