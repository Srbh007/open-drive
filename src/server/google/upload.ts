import 'server-only'
// Purpose: Google resumable upload sessions (browser-direct and server-relayed) (prd F7, F19).
import { env } from '@/env'
import { AppError } from '@/server/api/errors'

type CreateResumableSessionInput = {
  accessToken: string
  name: string
  mimeType: string
  size: number
  parentId: string
  /** Set to replace an existing file's content instead of creating a new file. */
  replaceFileId?: string
  /** Browser uploads need the app Origin so Google allows the CORS PUT; server relays omit it. */
  forBrowser?: boolean
}

export async function createResumableSession(input: CreateResumableSessionInput): Promise<string> {
  const { accessToken, name, mimeType, size, parentId, replaceFileId, forBrowser = true } = input
  const base = 'https://www.googleapis.com/upload/drive/v3/files'
  const url = replaceFileId
    ? `${base}/${encodeURIComponent(replaceFileId)}?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,version`
    : `${base}?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,version`

  const response = await fetch(url, {
    method: replaceFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(size),
      ...(forBrowser ? { Origin: env.NEXT_PUBLIC_APP_URL } : {}),
    },
    body: JSON.stringify(replaceFileId ? { name } : { name, parents: [parentId] }),
  })

  if (!response.ok) throw new AppError('UPSTREAM_ERROR', `Google refused the upload session (${response.status})`)
  const location = response.headers.get('Location')
  if (!location) throw new AppError('UPSTREAM_ERROR', 'Google did not return an upload session URL')
  return location
}

export type ChunkResult = { complete: false; receivedBytes: number } | { complete: true; providerFileId: string }

/** Sends one chunk of a server-relayed upload; Google answers 308 until the last chunk. */
export async function putChunk(sessionUrl: string, chunk: ArrayBuffer, start: number, total: number): Promise<ChunkResult> {
  const end = start + chunk.byteLength - 1
  const res = await fetch(sessionUrl, {
    method: 'PUT',
    headers: { 'Content-Length': String(chunk.byteLength), 'Content-Range': `bytes ${start}-${end}/${total}` },
    body: chunk,
  })
  if (res.status === 308) {
    const range = res.headers.get('range')
    const received = range ? Number(range.split('-')[1]) + 1 : 0
    return { complete: false, receivedBytes: received }
  }
  if (res.ok) {
    const body = (await res.json()) as { id?: string } // fields=id,... requested at session creation
    if (!body.id) throw new AppError('UPSTREAM_ERROR', 'Google did not return the uploaded file id')
    return { complete: true, providerFileId: body.id }
  }
  if (res.status === 404 || res.status === 410) throw new AppError('GONE', 'The upload session expired; start a new upload')
  throw new AppError('UPSTREAM_ERROR', `Google rejected the chunk (${res.status})`)
}
