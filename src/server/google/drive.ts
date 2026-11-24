// Purpose: authenticated Google Drive fetch (adds the Drive's access token, goes through the retry limiter) and the shared metadata field list.
import 'server-only'
import { getAccessToken } from './tokens'
import { fetchWithBackoff } from './limit'

export async function fetchWithToken(
  driveAccountId: string,
  url: string,
  options?: RequestInit,
): Promise<Response> {
  const token = await getAccessToken(driveAccountId)

  const headers = new Headers(options?.headers)
  headers.set('Authorization', `Bearer ${token}`)

  return fetchWithBackoff(driveAccountId, url, {
    ...options,
    headers,
  })
}

// Never fields=*: only what the index stores (rules.md, Google API).
export const COMMON_FIELDS = 'id,name,mimeType,size,modifiedTime,createdTime,version,parents,trashed,webViewLink,hasThumbnail,description,md5Checksum,sha256Checksum,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis)'
