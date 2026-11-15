// Purpose: proxy Google's short-lived thumbnail for a file at s/m/l size, cached privately by version.
import 'server-only'
import { AppError } from '@/server/api/errors'
import type { FileRow } from '@/server/access'
import { getAccessToken } from './tokens'

const SIZES = { s: 220, m: 600, l: 1600 } as const

function isGoogleThumbHost(link: string): boolean {
  const url = new URL(link)
  return url.protocol === 'https:' && (url.hostname.endsWith('.googleusercontent.com') || url.hostname.endsWith('.google.com'))
}

/** Never stores thumbnailLink (it expires); asks Google for a fresh one when the browser cache misses. */
export async function fetchThumbnail(file: FileRow, size: keyof typeof SIZES, req: Request): Promise<Response> {
  const etag = file.version ? `"${file.version}-${size}"` : null
  if (etag && req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { etag } })

  const token = await getAccessToken(file.driveAccountId)
  const meta = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.providerFileId)}?fields=thumbnailLink&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: req.signal,
  })
  if (meta.status === 404) throw new AppError('NOT_FOUND', 'File not found in Google Drive')
  if (!meta.ok) throw new AppError('UPSTREAM_ERROR', 'Google Drive did not return a thumbnail')
  const { thumbnailLink } = (await meta.json()) as { thumbnailLink?: string } // fields=thumbnailLink
  if (!thumbnailLink || !isGoogleThumbHost(thumbnailLink)) throw new AppError('NOT_FOUND', 'No thumbnail for this file')

  const bytes = await fetch(thumbnailLink.replace(/=s\d+$/, `=s${SIZES[size]}`), { headers: { Authorization: `Bearer ${token}` }, signal: req.signal })
  if (!bytes.ok || !bytes.body) throw new AppError('UPSTREAM_ERROR', 'Google Drive did not return a thumbnail')
  const headers = new Headers({ 'content-type': bytes.headers.get('content-type') ?? 'image/jpeg', 'cache-control': file.version ? 'private, max-age=604800' : 'private, max-age=86400', 'x-content-type-options': 'nosniff' })
  if (etag) headers.set('etag', etag)
  return new Response(bytes.body, { status: 200, headers })
}
