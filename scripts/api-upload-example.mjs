// Purpose: working example of the Open Drive API for AI-generated images — upload a file into a folder, get a
// permanent public raw link (/r/<slug>/<name.ext>) for Amazon, and check the link really serves the image.
//
// Usage (Node 22+, no packages needed):
//   OD_BASE_URL=https://open-drive.electroglobal.in \
//   OD_API_KEY=od_live_xxxxxxxx_... \
//   OD_FOLDER_ID=<folder uuid from the API key's folders> \
//   node scripts/api-upload-example.mjs ./P-0142_main.jpg [title]
//
// Prints one JSON line: { fileId, name, url, sizeBytes, check } — `url` is the link to paste into Amazon.
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const BASE = (process.env.OD_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
const KEY = process.env.OD_API_KEY
const FOLDER = process.env.OD_FOLDER_ID
const [filePath, title] = process.argv.slice(2)
const CHUNK = 4 * 1024 * 1024 // the API takes at most 4 MiB per request

if (!KEY || !FOLDER || !filePath) {
  console.error('Set OD_API_KEY and OD_FOLDER_ID, and pass a file path. See the comment at the top of this file.')
  process.exit(2)
}

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif' }

/** Every API answer is { success, data, error, meta }; throw the API's own message on failure. */
async function call(method, url, init = {}) {
  const res = await fetch(`${BASE}${url}`, { method, ...init, headers: { authorization: `Bearer ${KEY}`, ...(init.headers ?? {}) } })
  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after') ?? '5')
    await new Promise((r) => setTimeout(r, wait * 1000))
    return call(method, url, init)
  }
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.success) throw new Error(`${method} ${url} → ${res.status} ${body?.error?.code ?? ''}: ${body?.error?.message ?? res.statusText}`)
  return body.data
}

/** ≤ 4 MiB: one multipart request. Larger: start a session, send 4 MiB chunks, then complete. */
async function upload(bytes, name, mimeType) {
  if (bytes.length <= CHUNK) {
    const form = new FormData()
    form.append('file', new Blob([bytes], { type: mimeType }), name)
    form.append('name', name)
    return call('POST', `/api/v1/folders/${FOLDER}/files`, { body: form })
  }
  const session = await call('POST', '/api/v1/uploads', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ folderId: FOLDER, name, mimeType, sizeBytes: bytes.length }),
  })
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.length) - 1
    await call('PUT', `/api/v1/uploads/${session.uploadId}`, {
      headers: { 'content-range': `bytes ${start}-${end}/${bytes.length}`, 'content-type': 'application/octet-stream' },
      body: bytes.subarray(start, end + 1),
    })
  }
  return call('POST', `/api/v1/uploads/${session.uploadId}/complete`, {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(title ? { title } : {}),
  })
}

const bytes = await readFile(filePath)
const name = path.basename(filePath)
const mimeType = MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream'

const file = await upload(bytes, name, mimeType)
const link = await call('POST', `/api/v1/files/${file.id}/public-link`, {
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ kind: 'raw' }),
})

// The raw link is public: no key, no cookie — exactly how Amazon will fetch it.
const check = await fetch(link.url, { method: 'GET' })
console.log(JSON.stringify({
  fileId: file.id,
  name: file.name,
  url: link.url,
  sizeBytes: file.sizeBytes,
  check: { status: check.status, contentType: check.headers.get('content-type'), bytes: (await check.arrayBuffer()).byteLength },
}))
