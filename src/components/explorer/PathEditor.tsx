"use client"
// Purpose: Ctrl+L edit mode of the address bar — type "This PC\Drive\Folder" (or a portal page like /links) and press Enter.
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { fetchAllPages } from "@/lib/fetch-all-pages"
import { MSG } from "@/lib/messages"
import type { DriveSummary, FileItem } from "@/lib/types"
import { locationHref } from "./location"
import { useDrives } from "./use-explorer-data"
import type { Place } from "./use-place"

type ListFolders = (driveId: string, parentId: string | null) => Promise<Pick<FileItem, "id" | "name">[]>

/** Resolves a typed path segment by segment (case-insensitive names); null when any part does not exist. */
export async function resolvePath(text: string, drives: readonly Pick<DriveSummary, "id" | "label">[], listFolders: ListFolders): Promise<string | null> {
  const parts = text.split(/[\\/]+/).map((p) => p.trim()).filter(Boolean)
  if (parts[0]?.toLowerCase() === MSG.thisPc.toLowerCase()) parts.shift()
  if (parts.length === 0) return "/drive"
  const drive = drives.find((d) => d.label.toLowerCase() === parts[0].toLowerCase())
  if (!drive) return null
  let folderId: string | null = null
  for (const name of parts.slice(1)) {
    const folders = await listFolders(drive.id, folderId)
    const match = folders.find((f) => f.name.toLowerCase() === name.toLowerCase())
    if (!match) return null
    folderId = match.id
  }
  return locationHref({ driveId: drive.id, folderId })
}

const listFolders: ListFolders = (driveId, parentId) =>
  fetchAllPages<FileItem>(API.driveItems(driveId), { parent: parentId ?? undefined, foldersOnly: "true", sort: "name" })

export function PathEditor({ place, onDone }: { place: Place; onDone: () => void }) {
  const router = useRouter()
  const { data: drives = [] } = useDrives()
  const initial = place.isExplorer ? place.crumbs.map((c) => c.label).join("\\") : place.crumbs.at(-1)?.href ?? "/"
  const ref = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => ref.current?.select(), [])

  const go = async (text: string) => {
    if (text.startsWith("/") && !text.startsWith("/drive")) {
      router.push(text)
      return onDone()
    }
    try {
      const href = await resolvePath(text, drives, listFolders)
      if (!href) return void toast.error(`Open Drive can't find "${text}". Check the spelling and try again.`)
      router.push(href)
      onDone()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <input
      ref={ref}
      aria-label="Address"
      defaultValue={initial}
      className="h-full w-full min-w-0 rounded-md bg-transparent px-2 text-sm text-foreground outline-none"
      onKeyDown={(e) => {
        if (e.key === "Enter") void go(e.currentTarget.value.trim())
        if (e.key === "Escape") onDone()
      }}
      onBlur={onDone}
    />
  )
}
