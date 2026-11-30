"use client"
// Purpose: one custom folder (OD-137 D1) — its path, sub-folders, and every file from all its Drive parts in one list
// with a Drive badge; new sub-folder, rename, remove (files stay) and "Download as ZIP".
import * as React from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronRight, FolderPlus, Layers, Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { StatusBar } from "@/components/explorer/StatusBar"
import { useExplorerStore } from "@/components/explorer/store"
import { useDrives, useMe } from "@/components/explorer/use-explorer-data"
import { ItemsView } from "@/components/explorer/views/ItemsView"
import { API } from "@/lib/api-routes"
import { ApiError, errorMessage } from "@/lib/api-client"
import { MSG } from "@/lib/messages"
import type { CustomFolderDetail, DriveSummary, FileItem } from "@/lib/types"
import { CustomFolderNameDialog, RemoveCustomFolderDialog } from "./CustomFolderDialogs"
import { useCustomFolder, useCustomFolderItems, useCustomFolderMutations } from "./use-custom-folders"
import { ZipButton } from "./ZipMenuItem"

const ViewerModal = dynamic(() => import("@/components/viewers/ViewerModal").then((m) => m.ViewerModal), { ssr: false })

type Dialog = "new" | "rename" | "remove" | null

function Crumbs({ detail }: { detail: CustomFolderDetail }) {
  return (
    <nav aria-label={MSG.pathLabel} className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
      <Link href="/custom" className="od-focus rounded-sm px-1 text-muted-foreground hover:text-foreground">{MSG.customFolders}</Link>
      {detail.crumbs.map((c, i) => (
        <React.Fragment key={c.id}>
          <ChevronRight className="h-3 w-3 text-muted-foreground" aria-hidden />
          {i === detail.crumbs.length - 1
            ? <span aria-current="page" className="truncate px-1 font-semibold">{c.name}</span>
            : <Link href={`/custom/${c.id}`} className="od-focus truncate rounded-sm px-1 text-muted-foreground hover:text-foreground">{c.name}</Link>}
        </React.Fragment>
      ))}
    </nav>
  )
}

function Actions({ detail, onDialog }: { detail: CustomFolderDetail; onDialog: (d: Dialog) => void }) {
  return (
    <div role="toolbar" aria-label={MSG.commandsLabel} className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onDialog("new")}><FolderPlus aria-hidden /> {MSG.customFolderNew}</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => onDialog("rename")}><Pencil aria-hidden /> {MSG.customFolderRename}</Button>
      <ZipButton target={{ kind: "custom", id: detail.folder.id, name: detail.folder.name }} />
      <Button type="button" variant="outline" size="sm" onClick={() => onDialog("remove")}><Trash2 aria-hidden /> {MSG.customFolderRemove}</Button>
    </div>
  )
}

function Subfolders({ detail }: { detail: CustomFolderDetail }) {
  if (detail.subfolders.length === 0) return null
  return (
    <ul aria-label={MSG.customFolders} className="flex flex-wrap gap-2 px-4 pb-2">
      {detail.subfolders.map((f) => (
        <li key={f.id}>
          <Link href={`/custom/${f.id}`} title={MSG.customFolderSpreadOver(f.driveCount)} className="od-focus flex h-9 items-center gap-2 rounded-md border border-border bg-card px-3 text-sm hover:bg-accent">
            <Layers className="h-4 w-4 text-folder-tab" aria-hidden /> {f.name}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Dialogs for this folder; after removal the page moves to the parent (or the list). */
function FolderDialogs({ detail, open, onOpen }: { detail: CustomFolderDetail; open: Dialog; onOpen: (d: Dialog) => void }) {
  const router = useRouter()
  const { create, rename, remove } = useCustomFolderMutations()
  const close = (o: boolean) => { if (!o) onOpen(null) }
  const parentHref = detail.folder.parentId ? `/custom/${detail.folder.parentId}` : "/custom"
  return (
    <>
      <CustomFolderNameDialog open={open === "new"} onOpenChange={close} title={MSG.customFolderNew} submitLabel={MSG.customFolderCreate}
        onSubmit={(name) => create.mutateAsync({ name, parentId: detail.folder.id })} />
      <CustomFolderNameDialog open={open === "rename"} onOpenChange={close} title={MSG.customFolderRename} submitLabel={MSG.customFolderRename}
        initialName={detail.folder.name} onSubmit={(name) => rename.mutateAsync({ id: detail.folder.id, name })} />
      <RemoveCustomFolderDialog open={open === "remove"} onOpenChange={close} name={detail.folder.name}
        onConfirm={async () => { await remove.mutateAsync(detail.folder.id); router.push(parentHref) }} />
    </>
  )
}

function useViewer(files: readonly FileItem[]) {
  const [viewerId, setViewerId] = React.useState<string | null>(null)
  const index = viewerId === null ? -1 : files.findIndex((f) => f.id === viewerId)
  return { index, open: (f: FileItem) => setViewerId(f.id), setIndex: (i: number) => setViewerId(files[i]?.id ?? null), close: () => setViewerId(null) }
}

type FilesAreaProps = {
  source: ReturnType<typeof useCustomFolderItems>
  items: FileItem[]
  drives: DriveSummary[]
  label: string
  onOpen: (file: FileItem) => void
}

/** The files list, or a same-size loading placeholder / empty message. */
function FilesArea({ source, items, drives, label, onOpen }: FilesAreaProps) {
  const error = source.isError ? (source.error instanceof ApiError ? errorMessage(source.error) : MSG.folderError) : null
  // No empty role=grid (a11y: a grid needs rows) and no layout jump: the loading placeholder, the empty message and the
  // list all fill the same flex-1 area. Driven by data only, so the server and first client render match.
  const isEmpty = !source.isError && source.data?.pages[0]?.meta.total === 0
  let body: React.ReactNode
  if (!source.data && !source.isError) {
    body = <div className="min-h-0 flex-1" aria-busy="true"><span className="sr-only">{MSG.loading}</span></div>
  } else if (isEmpty) {
    body = (
      <div className="flex min-h-0 flex-1 items-start justify-center">
        <p className="py-16 text-center text-muted-foreground">{MSG.customFolderEmpty}</p>
      </div>
    )
  } else {
    body = (
      <ItemsView
        items={items}
        drives={drives}
        label={label}
        isLoading={source.isLoading}
        error={error}
        onRetry={() => void source.refetch()}
        hasNextPage={source.hasNextPage}
        isFetchingNextPage={source.isFetchingNextPage}
        fetchNextPage={() => void source.fetchNextPage()}
        onOpen={onOpen}
        empty={<p className="py-16 text-center text-muted-foreground">{MSG.customFolderEmpty}</p>}
      />
    )
  }
  return body
}

export function CustomFolderView({ id }: { id: string }) {
  const detail = useCustomFolder(id)
  const sort = useExplorerStore((s) => s.sort)
  const source = useCustomFolderItems(id, sort)
  const { data: drives = [] } = useDrives()
  const { data: me } = useMe()
  const items = React.useMemo<FileItem[]>(() => source.data?.pages.flatMap((p) => p.data) ?? [], [source.data])
  const selectionIds = useExplorerStore((s) => s.selection.ids)
  const selected = React.useMemo(() => items.filter((f) => selectionIds.has(f.id)), [items, selectionIds])
  const viewer = useViewer(items)
  const [dialog, setDialog] = React.useState<Dialog>(null)

  if (detail.isError) {
    return <p role="alert" className="p-6 text-muted-foreground">{errorMessage(detail.error)}</p>
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {detail.data && (
        <div className="flex flex-col gap-2 border-b border-border bg-muted px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Crumbs detail={detail.data} />
            <Actions detail={detail.data} onDialog={setDialog} />
          </div>
          <p className="text-xs text-muted-foreground">{MSG.customFolderSpreadOver(detail.data.folder.driveCount)}</p>
        </div>
      )}
      {detail.data && <div className="pt-2"><Subfolders detail={detail.data} /></div>}
      <FilesArea source={source} items={items} drives={drives} label={detail.data?.folder.name ?? MSG.customFolders} onOpen={viewer.open} />
      <StatusBar total={source.data?.pages[0]?.meta.total ?? 0} selected={selected} />
      {detail.data && <FolderDialogs detail={detail.data} open={dialog} onOpen={setDialog} />}
      {viewer.index >= 0 && (
        <ViewerModal isOpen files={items} currentIndex={viewer.index} onChangeIndex={viewer.setIndex} onClose={viewer.close} drives={drives} userId={me?.id}
          onAction={(action, file) => { if (action === "download") window.location.assign(API.fileContent(file.id, true)) }} />
      )}
    </div>
  )
}
