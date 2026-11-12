// Purpose: stream file bytes from Google Drive with Range passthrough — shared by /r, /d, /i and content routes.
import 'server-only'
import { AppError } from '@/server/api/errors'
import type { FileRow } from '@/server/access'
import { GOOGLE_EXPORTS } from '@/server/services/share-links'
import { getAccessToken } from './tokens'

export type StreamOptions = {
  range?: string | null
  signal?: AbortSignal
  /** Cache-Control for a successful response. */
  cacheControl: string
  /** inline (default) or attachment, with the file name. */
  disposition?: 'inline' | 'attachment'
  /** Extra headers such as X-Robots-Tag. */
  headers?: Record<string, string>
  /** HEAD request: headers from the index only, no Google call for normal files. */
  head?: boolean
}

const RANGE_PATTERN = /^bytes=\d*-\d*$/

// Types a browser would execute or render as a document on our origin. They are always
// downloaded (attachment) and sandboxed, so an uploaded .html or .svg can never run as us.
const ACTIVE_TYPES = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript|application\/x-javascript|text\/xsl|application\/x-shockwave-flash)/i

export function isActiveContent(mimeType: string): boolean {
  return ACTIVE_TYPES.test(mimeType)
}

function contentDisposition(kind: 'inline' | 'attachment', name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/** True for Docs/Sheets/Slides etc., which have no bytes and must be exported. */
export function isGoogleNative(file: Pick<FileRow, 'mimeType'>): boolean {
  return file.mimeType.startsWith('application/vnd.google-apps.')
}

/**
 * Proxies the file body unbuffered (rules.md: streaming). Normal files forward Range and
 * return 200/206; Google-native files are exported (no Range, unknown length).
 */
export async function streamFile(file: FileRow, opts: StreamOptions): Promise<Response> {
  if (file.isFolder) throw new AppError('UNPROCESSABLE', 'Folders have no file content')
  const exported = GOOGLE_EXPORTS[file.mimeType]
  if (isGoogleNative(file) && !exported) throw new AppError('UNPROCESSABLE', 'This Google file type cannot be downloaded')

  const contentType = exported?.mime ?? file.mimeType
  const downloadName = exported && !file.name.toLowerCase().endsWith(`.${exported.ext}`) ? `${file.name}.${exported.ext}` : file.name
  const active = isActiveContent(contentType)
  const headers = new Headers({
    ...(opts.headers ?? {}),
    'content-type': contentType,
    'content-disposition': contentDisposition(active ? 'attachment' : (opts.disposition ?? 'inline'), downloadName),
    'x-content-type-options': 'nosniff',
    'cache-control': opts.cacheControl,
    // User bytes never run scripts on the app origin, whatever their type (default-src 'none' blocks
    // all script). `sandbox` is skipped for PDFs because Chrome's PDF viewer refuses sandboxed documents.
    'content-security-policy': `${contentType === 'application/pdf' ? '' : 'sandbox; '}default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'`,
    'cross-origin-resource-policy': 'cross-origin',
  })
  if (!exported) headers.set('accept-ranges', 'bytes')

  if (opts.head && !exported) {
    headers.set('content-length', String(file.size))
    return new Response(null, { status: 200, headers })
  }

  const range = !exported && opts.range && RANGE_PATTERN.test(opts.range) ? opts.range : null
  const id = encodeURIComponent(file.providerFileId)
  const url = exported
    ? `https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(exported.mime)}`
    : `https://www.googleapis.com/drive/v3/files/${id}?alt=media&supportsAllDrives=true`
  const upstream = await fetch(url, {
    method: 'GET',
    // identity: Node's fetch would transparently gunzip and the forwarded Content-Length would be wrong.
    headers: { Authorization: `Bearer ${await getAccessToken(file.driveAccountId)}`, 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}) },
    signal: opts.signal,
  })

  if (upstream.status === 416) {
    return new Response('Requested range not satisfiable', { status: 416, headers: { 'content-range': upstream.headers.get('content-range') ?? `bytes */${file.size}` } })
  }
  if (upstream.status === 404) throw new AppError('NOT_FOUND', 'File not found in Google Drive')
  if (!upstream.ok || !upstream.body) throw new AppError('UPSTREAM_ERROR', 'Google Drive did not return the file')

  const encoded = upstream.headers.get('content-encoding')
  for (const name of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name)
    if (value && !(encoded && name === 'content-length')) headers.set(name, value)
  }
  if (opts.head) {
    await upstream.body.cancel()
    return new Response(null, { status: 200, headers })
  }
  return new Response(upstream.body, { status: upstream.status, headers })
}
