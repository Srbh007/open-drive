// Purpose: labels, icons and shortcuts for every explorer command, shared by the command bar and context menus.
import type { LucideIcon } from "lucide-react"
import {
  ClipboardPaste, Copy, Download, ExternalLink, Eye, FileUp, FolderPlus, FolderTree, FolderUp, Info, Link2,
  Pencil, Scissors, SquareCheck, SquareDashed, Trash2,
} from "lucide-react"
import type { CommandId } from "./commands"

export type CommandItem = { label: string; icon: LucideIcon; shortcut?: string }

export const COMMAND_ITEMS: Record<CommandId, CommandItem> = {
  open: { label: "Open", icon: ExternalLink, shortcut: "Enter" },
  preview: { label: "Preview", icon: Eye, shortcut: "Space" },
  newFolder: { label: "Folder", icon: FolderPlus, shortcut: "Ctrl+Shift+N" },
  uploadFiles: { label: "Upload files", icon: FileUp },
  uploadFolder: { label: "Upload folder", icon: FolderUp },
  cut: { label: "Cut", icon: Scissors, shortcut: "Ctrl+X" },
  copy: { label: "Copy", icon: Copy, shortcut: "Ctrl+C" },
  paste: { label: "Paste", icon: ClipboardPaste, shortcut: "Ctrl+V" },
  rename: { label: "Rename", icon: Pencil, shortcut: "F2" },
  delete: { label: "Delete", icon: Trash2, shortcut: "Delete" },
  download: { label: "Download", icon: Download },
  shareEdit: { label: "Copy link", icon: Link2 },
  shareView: { label: "Copy view-only link", icon: Link2 },
  shareImage: { label: "Copy image link", icon: Link2 },
  shareRaw: { label: "Copy raw link", icon: Link2 },
  editInGoogle: { label: "Edit in Google", icon: ExternalLink },
  properties: { label: "Properties", icon: Info, shortcut: "Alt+Enter" },
  selectAll: { label: "Select all", icon: SquareCheck, shortcut: "Ctrl+A" },
  invertSelection: { label: "Invert selection", icon: SquareDashed },
  socialSetup: { label: "Set up social folders", icon: FolderTree },
}

export const NEW_MENU: CommandId[] = ["newFolder", "uploadFiles", "uploadFolder"]
export const SHARE_MENU: CommandId[] = ["shareEdit", "shareView", "shareImage", "shareRaw"]
export const MORE_MENU: CommandId[] = ["download", "editInGoogle", "properties", "selectAll", "invertSelection", "socialSetup"]
export const CLIPBOARD_BUTTONS: CommandId[] = ["cut", "copy", "paste", "rename"]
