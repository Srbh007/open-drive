// Purpose: "Upload folder" — recreate the picked folder tree with POST /folders, then upload each file into its folder.
import { api } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import type { FileItem } from "@/lib/types"

/** Folder paths (parents before children) and the folder path of every file, from `webkitRelativePath`. */
export function planFolderUpload(paths: readonly string[]): { folders: string[]; fileDirs: string[] } {
  const folders = new Set<string>()
  const fileDirs = paths.map((p) => {
    const parts = p.split("/").filter(Boolean)
    parts.pop()
    for (let i = 1; i <= parts.length; i++) folders.add(parts.slice(0, i).join("/"))
    return parts.join("/")
  })
  const ordered = [...folders].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))
  return { folders: ordered, fileDirs }
}

/** Creates the folders and returns a map from folder path to the new folder id. */
export async function createFolderTree(driveId: string, parentId: string | null, folders: readonly string[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  for (const path of folders) {
    const slash = path.lastIndexOf("/")
    const parentPath = slash === -1 ? "" : path.slice(0, slash)
    const name = path.slice(slash + 1)
    const created = await api.post<FileItem>(API.folders, { driveId, parentId: parentPath ? ids.get(parentPath) ?? parentId : parentId, name })
    ids.set(path, created.id)
  }
  return ids
}
