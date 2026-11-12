// Purpose: explorer URLs. /drive = This PC, /drive/<driveId> = Drive root, /drive/<driveId>/<folderId> = a folder; ?q= searches.

export type ExplorerLocation = { driveId: string | null; folderId: string | null; query: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseLocation(pathname: string, search: string): ExplorerLocation {
  const parts = pathname.split("/").filter(Boolean)
  const query = new URLSearchParams(search).get("q")?.trim() ?? ""
  if (parts[0] !== "drive") return { driveId: null, folderId: null, query }
  const driveId = parts[1] && UUID.test(parts[1]) ? parts[1] : null
  const folderId = driveId && parts[2] && UUID.test(parts[2]) ? parts[2] : null
  return { driveId, folderId, query }
}

export function locationHref(loc: { driveId?: string | null; folderId?: string | null; query?: string }): string {
  let path = "/drive"
  if (loc.driveId) path += `/${loc.driveId}`
  if (loc.driveId && loc.folderId) path += `/${loc.folderId}`
  return loc.query ? `${path}?q=${encodeURIComponent(loc.query)}` : path
}
