// Purpose: runs explorer commands against the v1 API (rename, new folder, delete + Undo, cut/paste, links, Google edit).
// The server owns every rule; this hook only calls it, shows toasts and refreshes the affected folder lists.
import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"
import { copyShareLink, RAW_LINK_COPIED } from "@/lib/share-link"
import type { FileItem, LinkKind } from "@/lib/types"
import { commandStates, type CommandContext, type CommandId } from "./commands"
import { locationHref, type ExplorerLocation } from "./location"
import { isTempId, optimisticAddFolder, optimisticRename, placeholderFolder, restoreSnapshot, settleFolder } from "./optimistic"
import { invertSelection, selectAll, useExplorerStore } from "./store"
import { queryKeys } from "./use-explorer-data"

export type CommandDeps = {
  location: ExplorerLocation
  items: readonly FileItem[]
  canEdit: boolean
  isAdmin: boolean
  openViewer: (file: FileItem) => void
  pickUpload: (kind: "files" | "folder") => void
}

/** "New folder", "New folder (2)", … — the first name not already used in the loaded listing. */
export function uniqueName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base} (${n})`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
  return `${base} (${Date.now()})`
}

function triggerDownload(file: FileItem): void {
  const a = document.createElement("a")
  a.href = API.fileContent(file.id, true)
  a.download = file.name
  a.rel = "noopener"
  document.body.appendChild(a)
  a.click()
  a.remove()
}

// "Copy link" sends no kind so the admin's copy_link_default setting decides (edit or view).
const SHARE_KIND: Partial<Record<CommandId, LinkKind | "default">> = { shareEdit: "default", shareView: "view", shareImage: "image", shareRaw: "raw" }

type BulkResult = { links: { fileId: string; name: string; url: string }[]; skipped: { fileId: string; name: string | null; reason: string }[] }

/** "name<TAB>link" rows paste into Google Sheets / Excel as two columns (prd F25). */
export function linksAsSheetRows(links: BulkResult["links"]): string {
  return links.map((l) => `${l.name.replace(/[\t\r\n]+/g, " ")}\t${l.url}`).join("\n")
}

async function shareMany(files: readonly FileItem[], kind: LinkKind | undefined): Promise<void> {
  const result = await api.post<BulkResult>(API.shareLinksBulk, { fileIds: files.map((f) => f.id), ...(kind ? { kind } : {}) })
  if (result.links.length === 0) return void toast.error(MSG.bulkNone(result.skipped.length))
  try {
    await navigator.clipboard.writeText(linksAsSheetRows(result.links))
  } catch {
    return void toast.error(MSG.clipboardBlocked)
  }
  toast.success(MSG.bulkCopied(result.links.length), {
    description: result.skipped.length > 0 ? MSG.bulkSkipped(result.skipped.length, [...new Set(result.skipped.map((s) => s.reason))].join(", ")) : MSG.bulkPasteHint,
  })
}

async function shareLink(file: FileItem, kind: LinkKind | undefined): Promise<void> {
  const link = await copyShareLink(file.id, kind)
  if (link.kind === "raw") toast.success(RAW_LINK_COPIED)
  else if (link.kind === "image") toast.success(MSG.imageLinkCopied)
  else toast.success(MSG.linkCopied(link.kind))
}

async function openInGoogle(file: FileItem): Promise<void> {
  const tab = window.open("", "_blank") // opened before the await so pop-up blockers allow it
  try {
    const { url } = await api.post<{ url: string }>(API.fileGoogleEdit(file.id))
    if (tab) {
      tab.opener = null
      tab.location.href = url
    } else window.location.href = url
  } catch (err) {
    tab?.close()
    throw err
  }
}

export function useExplorerCommands(deps: CommandDeps) {
  const qc = useQueryClient()
  const router = useRouter()
  const selection = useExplorerStore((s) => s.selection)
  const clipboard = useExplorerStore((s) => s.clipboard)
  const depsRef = React.useRef(deps)
  depsRef.current = deps

  const selected = React.useMemo(() => deps.items.filter((f) => selection.ids.has(f.id)), [deps.items, selection])
  const ctx: CommandContext = {
    inFolder: Boolean(deps.location.driveId),
    isSearch: deps.location.query.length > 0,
    selected,
    itemCount: deps.items.length,
    canEdit: deps.canEdit,
    isAdmin: deps.isAdmin,
    clipboard,
  }
  const states = commandStates(ctx)
  const statesRef = React.useRef(states)
  statesRef.current = states
  const selectedRef = React.useRef(selected)
  selectedRef.current = selected

  const refresh = React.useCallback(
    (driveId: string | null) => {
      if (driveId) void qc.invalidateQueries({ queryKey: queryKeys.itemsOfDrive(driveId) })
      // Every other view that lists files: search, breadcrumbs, Home (dashboard), Gallery, Favorites, Links.
      for (const key of [["search"], ["chain"], ["dashboard"], ["gallery"], ["favorites"], ["links"], ["drives"]]) {
        void qc.invalidateQueries({ queryKey: key })
      }
    },
    [qc],
  )

  const remove = React.useCallback(
    async (files: readonly FileItem[]) => {
      const ids = files.map((f) => f.id)
      const driveId = files[0]?.driveAccountId ?? null
      await api.post(API.filesBatch, { action: "trash", ids })
      useExplorerStore.getState().clearSelection()
      refresh(driveId)
      toast(MSG.deleted(ids.length), {
        action: {
          label: MSG.undo,
          onClick: () => {
            api
              .post<{ ids: string[] }>(API.filesRestore, { ids })
              .then((res) => {
                toast.success(MSG.restored(res.ids.length))
                refresh(driveId)
              })
              .catch((err: unknown) => toast.error(errorMessage(err)))
          },
        },
      })
    },
    [refresh],
  )

  const paste = React.useCallback(async () => {
    const clip = useExplorerStore.getState().clipboard
    const { location } = depsRef.current
    if (!clip || !location.driveId) return
    if (clip.driveId !== location.driveId) return void toast(clip.mode === "copy" ? MSG.crossDriveCopy : MSG.crossDriveMove)
    const action = clip.mode === "copy" ? "copy" : "move"
    try {
      const res = await api.post<{ ids: string[] }>(API.filesBatch, { action, ids: clip.ids, targetFolderId: location.folderId })
      // A cut is consumed by the paste; a copy can be pasted again, like Windows.
      if (action === "move") useExplorerStore.getState().setClipboard(null)
      refresh(location.driveId)
      toast.success(action === "copy" ? MSG.copied(res.ids.length) : MSG.moved(res.ids.length))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }, [refresh])

  const newFolder = React.useCallback(async () => {
    const { location, items } = depsRef.current
    if (!location.driveId) return
    const taken = new Set(items.map((f) => f.name.toLowerCase()))
    const name = uniqueName(MSG.newFolderName, taken)
    // The folder appears at once as a dimmed placeholder; the server's folder replaces it, or it is removed on failure.
    const temp = placeholderFolder(location.driveId, location.folderId, name)
    await optimisticAddFolder(qc, temp)
    let created: FileItem
    try {
      created = await api.post<FileItem>(API.folders, { driveId: location.driveId, parentId: location.folderId, name })
    } catch (err) {
      settleFolder(qc, temp, null)
      refresh(location.driveId)
      throw err
    }
    settleFolder(qc, temp, created)
    refresh(location.driveId)
    const store = useExplorerStore.getState()
    store.setSelection({ ids: new Set([created.id]), anchor: created.id, focus: created.id })
    store.setRenaming(created.id)
  }, [refresh, qc])

  const execute = React.useCallback(
    async (id: CommandId, target: FileItem | undefined) => {
      const d = depsRef.current
      // A placeholder folder still waiting for the server has no real id yet: it never reaches a command.
      const files = (target ? [target] : selectedRef.current).filter((f) => !isTempId(f.id))
      const one = files.length === 1 ? files[0] : undefined
      const store = useExplorerStore.getState()
      const order = d.items.map((f) => f.id)
      const kind = SHARE_KIND[id]
      if (kind && files.length > 1) {
        await shareMany(files, kind === "default" ? undefined : kind)
        void qc.invalidateQueries({ queryKey: ["links"] })
        return
      }
      if (kind && one) {
        await shareLink(one, kind === "default" ? undefined : kind)
        void qc.invalidateQueries({ queryKey: ["links"] })
        return
      }
      switch (id) {
        case "open":
          if (!one) return
          if (one.isFolder) return router.push(locationHref({ driveId: one.driveAccountId, folderId: one.id }))
          return d.openViewer(one)
        case "preview": return one && !one.isFolder ? d.openViewer(one) : undefined
        case "newFolder": return newFolder()
        case "uploadFiles": return d.pickUpload("files")
        case "uploadFolder": return d.pickUpload("folder")
        case "cut":
        case "copy":
          if (files.length === 0) return
          store.setClipboard({ mode: id, ids: files.map((f) => f.id), driveId: files[0].driveAccountId })
          return id === "cut" ? void toast(MSG.cut(files.length)) : undefined
        case "paste": return paste()
        case "rename": return one ? store.setRenaming(one.id) : undefined
        case "delete": return files.length > 0 ? remove(files) : undefined
        case "download": return files.filter((f) => !f.isFolder).forEach(triggerDownload)
        case "editInGoogle": return one ? openInGoogle(one) : undefined
        case "properties": return store.toggleDetails(true)
        case "selectAll": return store.setSelection(selectAll(order))
        case "invertSelection": return store.setSelection(invertSelection(store.selection, order))
        case "socialSetup":
          if (!one) return
          await api.post(API.folderSocialSetup(one.id))
          refresh(one.driveAccountId)
          return void toast.success(MSG.socialDone)
      }
    },
    [newFolder, paste, remove, refresh, router, qc],
  )

  /** Runs a command if it applies; a disabled command shows its reason instead of failing at the API. */
  const run = React.useCallback(
    (id: CommandId, target?: FileItem) => {
      const state = target ? null : statesRef.current[id]
      if (state && !state.enabled) {
        if (state.reason) toast(state.reason)
        return
      }
      execute(id, target).catch((err: unknown) => toast.error(errorMessage(err)))
    },
    [execute],
  )

  const rename = React.useCallback(
    async (file: FileItem, name: string) => {
      const trimmed = name.trim()
      useExplorerStore.getState().setRenaming(null)
      if (trimmed === file.name) return
      if (!trimmed) return void toast.error(MSG.renameEmpty)
      if (isTempId(file.id)) return
      // The new name shows at once in every cached listing; a failed call puts the old data back.
      const previous = await optimisticRename(qc, file, trimmed)
      try {
        await api.patch<FileItem>(API.file(file.id), { name: trimmed })
      } catch (err) {
        restoreSnapshot(qc, previous)
        toast.error(errorMessage(err))
      }
      refresh(file.driveAccountId)
    },
    [refresh, qc],
  )

  return { states, selected, run, rename }
}
