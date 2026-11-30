"use client"
// Purpose: the "Download as ZIP" menu entry (OD-137 D7) for the explorer's context menu and command bar, and the button
// used on a custom folder's page. The work itself is in lib/zip-download.ts and only starts on click.
import { FolderArchive } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { MSG } from "@/lib/messages"
import type { FileItem } from "@/lib/types"
import { downloadFolderZip, type ZipSource } from "@/lib/zip-download"

/** The one selected folder as a ZIP source, or null when the selection is not exactly one folder. */
export function selectedFolderZip(selected: readonly FileItem[]): ZipSource | null {
  const one = selected.length === 1 ? selected[0] : null
  return one?.isFolder ? { kind: "folder", id: one.id, name: one.name } : null
}

export function ZipMenuItem({ target }: { target: ZipSource | null }) {
  return (
    <DropdownMenuItem disabled={!target} onClick={() => { if (target) void downloadFolderZip(target) }}>
      <FolderArchive aria-hidden /> <span className="flex-1">{MSG.downloadZip}</span>
    </DropdownMenuItem>
  )
}

export function ZipButton({ target }: { target: ZipSource }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void downloadFolderZip(target)}>
      <FolderArchive aria-hidden /> {MSG.downloadZip}
    </Button>
  )
}
