"use client"
// Purpose: the folder page — command bar, items view (folder or search results), details pane, status bar,
// viewer, uploads and shortcuts, all wired to the v1 API through useExplorerCommands.
import * as React from "react"
import dynamic from "next/dynamic"
import { useFolderChain } from "./use-explorer-data"
import { UploadCloud } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ApiError, errorMessage } from "@/lib/api-client"
import { getViewerKind } from "@/lib/viewers"
import { preloadViewers } from "@/components/viewers/preload"
import { MSG } from "@/lib/messages"
import type { FileItem } from "@/lib/types"
import { CommandBar } from "./CommandBar"
import type { CommandId } from "./commands"
import { DetailsPane } from "./DetailsPane"
import { ExplorerProvider, type ExplorerContextValue } from "./explorer-context"
import { ItemContextMenu } from "./ItemContextMenu"
import { StatusBar } from "./StatusBar"
import { ThisPcView } from "./ThisPcView"
import { useExplorerStore } from "./store"
import { useExplorerCommands } from "./use-explorer-commands"
import { isAdminRole, useDrives, useFolderItems, useMe, useSearch } from "./use-explorer-data"
import { UploadTray, useExplorerUploads } from "./use-explorer-uploads"
import { useItemShortcuts } from "./use-item-shortcuts"
import { usePlace } from "./use-place"
import { ItemsView } from "./views/ItemsView"

const ViewerModal = dynamic(() => import("@/components/viewers/ViewerModal").then((m) => m.ViewerModal), { ssr: false })

const VIEWER_ACTIONS: Record<string, CommandId> = { "copy-link": "shareEdit", download: "download", "edit-google": "editInGoogle" }

function EmptyFolder({ canUpload, onUpload, isSearch }: { canUpload: boolean; onUpload: () => void; isSearch: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-muted-foreground">
      <p>{isSearch ? MSG.noResults : MSG.folderEmpty}</p>
      {!isSearch && canUpload && (
        <Button variant="outline" size="sm" onClick={onUpload}>
          <UploadCloud aria-hidden /> Upload files
        </Button>
      )}
    </div>
  )
}

function useItems() {
  const place = usePlace()
  const { location } = place
  const sort = useExplorerStore((s) => s.sort)
  const folder = useFolderItems(location.driveId, location.folderId, sort, { enabled: !location.query })
  const search = useSearch(location.query, location.driveId)
  const source = location.query ? search : folder
  const items = React.useMemo(() => source.data?.pages.flatMap((p) => p.data) ?? [], [source.data])
  return { place, source, items, total: source.data?.pages[0]?.meta.total ?? 0 }
}

export function DriveExplorer() {
  const { place, source, items, total } = useItems()
  const { location } = place
  const { data: me } = useMe()
  const { data: drives = [], isLoading: drivesLoading } = useDrives()
  const drive = drives.find((d) => d.id === location.driveId)
  // The server decides (role, Drive grant or folder grant, Drive connected) and re-checks on every write:
  // inside a folder the folder's own right applies, at the Drive root the Drive's.
  const { data: path } = useFolderChain(location.folderId)
  const canEdit = location.folderId ? Boolean(path?.canEdit) : Boolean(drive?.canEdit)
  const files = React.useMemo(() => items.filter((f) => !f.isFolder), [items])
  // The viewers this folder will need (PDF, Word, Excel, code, video) download while the user is still browsing.
  const kindKey = React.useMemo(() => [...new Set(files.map((f) => getViewerKind(f.mimeType)))].sort().join(","), [files])
  React.useEffect(() => { if (kindKey) preloadViewers(kindKey.split(",") as ReturnType<typeof getViewerKind>[]) }, [kindKey])
  // Track the open file by id: a refresh that re-sorts the list must not switch the viewer to another file.
  const [viewerId, setViewerId] = React.useState<string | null>(null)
  const viewerIndex = viewerId === null ? null : files.findIndex((f) => f.id === viewerId)
  const openViewer = React.useCallback((file: FileItem) => setViewerId(file.id), [])
  const setViewerIndex = React.useCallback((i: number) => setViewerId(files[i]?.id ?? null), [files])
  const uploads = useExplorerUploads(location.driveId, location.folderId)
  const { states, selected, run, rename } = useExplorerCommands({ location, items, canEdit, isAdmin: isAdminRole(me?.role), openViewer, pickUpload: uploads.pick })
  useItemShortcuts(run, (id) => states[id]?.enabled ?? true)

  const value: ExplorerContextValue = { location, items, drives, total, states, selected, run, rename }
  // Never show "no access" while the Drive list is still loading.
  if (!location.driveId && !location.query) return <ThisPcView drives={drives} isLoading={drivesLoading} />

  return (
    <ExplorerProvider value={value}>
      <CommandBar />
      <div
        className="flex min-h-0 flex-1"
        onDragOver={(e) => { if (states.uploadFiles.enabled && e.dataTransfer.types.includes("Files")) e.preventDefault() }}
        onDrop={(e) => {
          if (!states.uploadFiles.enabled || e.dataTransfer.files.length === 0) return
          e.preventDefault()
          uploads.addUploads(Array.from(e.dataTransfer.files))
        }}
      >
        <ItemContextMenu>
          {(onTarget) => (
            <ItemsView
              items={items}
              drives={drives}
              label={location.query ? MSG.searchResults(location.query) : place.name}
              isLoading={source.isLoading}
              error={source.isError ? (source.error instanceof ApiError ? errorMessage(source.error) : MSG.folderError) : null}
              onRetry={() => void source.refetch()}
              hasNextPage={source.hasNextPage}
              isFetchingNextPage={source.isFetchingNextPage}
              fetchNextPage={() => void source.fetchNextPage()}
              onOpen={(item) => run("open", item)}
              onRename={(item, name) => void rename(item, name)}
              onContextMenu={(_, item) => onTarget(item !== null)}
              empty={<EmptyFolder canUpload={states.uploadFiles.enabled} onUpload={() => run("uploadFiles")} isSearch={Boolean(location.query)} />}
            />
          )}
        </ItemContextMenu>
        <DetailsPane />
      </div>
      <StatusBar total={total} selected={selected} />
      {uploads.inputs}
      <UploadTray uploads={uploads.uploads} onCancel={uploads.cancelUpload} />
      {viewerIndex !== null && viewerIndex >= 0 && (
        <ViewerModal
          isOpen
          files={files}
          currentIndex={viewerIndex}
          onChangeIndex={setViewerIndex}
          onClose={() => setViewerId(null)}
          drives={drives}
          onAction={(action, file) => { const id = VIEWER_ACTIONS[action]; if (id) run(id, file) }}
          userId={me?.id}
        />
      )}
    </ExplorerProvider>
  )
}
