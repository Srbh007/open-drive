"use client"
// Purpose: a read-only list of files from anywhere (Home recent, Gallery, Favorites); opening one goes to its folder.
import * as React from "react"
import { useRouter } from "next/navigation"
import type { FileItem, ViewMode } from "@/lib/types"
import { locationHref } from "./location"
import { StatusBar } from "./StatusBar"
import { useExplorerStore } from "./store"
import { useDrives } from "./use-explorer-data"
import { ItemsView } from "./views/ItemsView"

type Props = {
  items: readonly FileItem[]
  total?: number
  view?: ViewMode
  label: string
  isLoading: boolean
  isError: boolean
  onRetry: () => void
  empty: string
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  fetchNextPage?: () => void
}

export function FileCollection(props: Props) {
  const router = useRouter()
  const { data: drives = [] } = useDrives()
  const selectionIds = useExplorerStore((s) => s.selection.ids)
  const selected = React.useMemo(() => props.items.filter((f) => selectionIds.has(f.id)), [props.items, selectionIds])
  const open = (item: FileItem) =>
    router.push(locationHref({ driveId: item.driveAccountId, folderId: item.isFolder ? item.id : item.parentId }))

  // Enter opens the selected item here too (the folder page gets this from its shortcut hook).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || selected.length !== 1) return
    if (!(e.target instanceof HTMLElement) || !e.target.closest("[role=grid]")) return
    e.preventDefault()
    open(selected[0])
  }

  return (
    <div className="contents" onKeyDown={onKeyDown}>
      <ItemsView
        items={props.items}
        drives={drives}
        view={props.view}
        label={props.label}
        isLoading={props.isLoading}
        error={props.isError ? "Couldn't load these files. Check your connection and try again." : null}
        onRetry={props.onRetry}
        hasNextPage={props.hasNextPage}
        isFetchingNextPage={props.isFetchingNextPage}
        fetchNextPage={props.fetchNextPage}
        onOpen={open}
        empty={<p className="py-16 text-center text-muted-foreground">{props.empty}</p>}
      />
      <StatusBar total={props.total ?? props.items.length} selected={selected} />
    </div>
  )
}
