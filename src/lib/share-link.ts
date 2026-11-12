// Purpose: copies a share link to the clipboard after creating it.
import { api } from '@/lib/api-client'
import { API } from '@/lib/api-routes'
import type { LinkKind, ShareLinkResult } from '@/lib/types'

export const RAW_LINK_COPIED = 'Raw link copied: anyone with the link can download this file'

export async function copyShareLink(fileId: string, kind?: LinkKind): Promise<ShareLinkResult> {
  const link = await api.post<ShareLinkResult>(API.shareLinks, kind ? { fileId, kind } : { fileId })
  await navigator.clipboard.writeText(link.url)
  return link
}
