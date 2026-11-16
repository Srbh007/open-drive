# Open Drive API — AI images → Open Drive → Amazon raw link

How a script or browser extension uploads generated images and gets a **permanent public link with the real file
extension** (`https://<site>/r/<slug>/<name>.jpg`) to paste into Amazon. Full contract: `docs/openapi.json`
(also served at `/api/v1/openapi.json`). Working example: `scripts/api-upload-example.mjs`. Putting the key into another
website, portal or automation tool: `docs/api-setup-guide.md`.

## 1. Create an API key (once)

1. Sign in as the **owner** → **Settings → API keys → Create key**.
2. **Name:** e.g. `AI image extension`.
3. **Scopes:** tick `files:write` (upload) and `links:create` (make the link). Add `files:read` only if the tool must
   list files.
4. **Folders:** pick the one folder the images should go to (e.g. `Amazon / Generated`). The key can reach only that
   folder and what is inside it — nothing else in your Drives.
5. **Expiry:** default 90 days (max 365, or none). **Rate limit:** default 120 requests/minute.
6. Copy the key (`od_live_xxxxxxxx_…`) — it is shown **once**. Also note the folder's id: open the folder in Open Drive — it is the last part of
   the address, `/drive/<driveId>/<folderId>`.

Keep the key secret: anyone holding it can upload into that folder and make files there public. Rotate or revoke it
on the same screen.

## 2. Calling the API

- Base URL: `https://open-drive.electroglobal.in`
- Every request: header `Authorization: Bearer od_live_xxxxxxxx_…`
- Every JSON answer has the same envelope:

```json
{ "success": true,  "data": { … }, "error": null, "meta": null }
{ "success": false, "data": null,  "error": { "code": "FORBIDDEN", "message": "This API key cannot reach this folder" }, "meta": null }
```

## 3. The three calls for one image

| Step | Request | Scope | Returns (`data`) |
|---|---|---|---|
| 1a. Upload ≤ 4 MB | `POST /api/v1/folders/{folderId}/files` — multipart, field `file` (+ optional `name`) | files:write | File `{ id, name, mimeType, sizeBytes, width, height, … }` (201) |
| 1b. Upload > 4 MB | `POST /api/v1/uploads` `{ folderId, name, mimeType, sizeBytes }` → `PUT /api/v1/uploads/{uploadId}` per 4 MiB chunk with `Content-Range: bytes start-end/total` → `POST /api/v1/uploads/{uploadId}/complete` `{ title? }` | files:write | `{ uploadId, chunkSize, expiresAt }`, then the File |
| 2. Public raw link | `POST /api/v1/files/{fileId}/public-link` `{ "kind": "raw" }` | links:create | `{ slug, kind, url, created, name }` (201) |
| 3. Use it | `GET {url}` — public, no key | – | the image bytes, `Content-Type: image/jpeg` etc. |

- `kind: "raw"` (default) → `/r/<slug>/<original name.ext>`: the real bytes with the real extension — use this for
  Amazon. `kind: "image"` → `/i/<slug>.<ext>`: an image-only link for web pages.
- Calling step 2 again for the same file returns the **same URL** (`created: false`). Links never expire; turn one off
  on the **Links** page (Revoke). Deleting the file also turns its links off.
- Other useful calls: `GET /api/v1/folders/{folderId}/files?type=image&modifiedSince=…` (needs files:read),
  `POST /api/v1/files/{fileId}/links` `{ expiresInSeconds }` — a *temporary* signed link (max 24 h), not for Amazon.

## 4. curl

```bash
KEY=od_live_xxxxxxxx_...; FOLDER=<folder uuid>; BASE=https://open-drive.electroglobal.in

# 1. upload (≤ 4 MB)
curl -s -H "Authorization: Bearer $KEY" -F "file=@P-0142_main.jpg" "$BASE/api/v1/folders/$FOLDER/files"
# → {"success":true,"data":{"id":"6f1c…","name":"P-0142_main.jpg",…}}

# 2. permanent raw link
curl -s -X POST -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"kind":"raw"}' "$BASE/api/v1/files/6f1c…/public-link"
# → {"success":true,"data":{"url":"https://open-drive.electroglobal.in/r/AbC…/P-0142_main.jpg","created":true,…}}

# 3. check it (no key)
curl -sI "https://open-drive.electroglobal.in/r/AbC…/P-0142_main.jpg"
```

## 5. Browser extension (Manifest V3)

Make the calls from the extension's **background service worker**, not a content script (content scripts are blocked
by CORS; the background worker is not, given host permission). Store the key in `chrome.storage.local`, never in the
code you publish.

```json
// manifest.json (parts)
{ "manifest_version": 3, "permissions": ["storage"],
  "host_permissions": ["https://open-drive.electroglobal.in/*", "<the AI image site>/*"],
  "background": { "service_worker": "background.js", "type": "module" } }
```

```js
// background.js — called with the generated image's URL (e.g. from a context-menu click or a message)
const BASE = 'https://open-drive.electroglobal.in'

async function api(method, path, key, body, headers = {}) {
  const res = await fetch(BASE + path, { method, body, headers: { Authorization: `Bearer ${key}`, ...headers } })
  const json = await res.json()
  if (!json.success) throw new Error(`${json.error.code}: ${json.error.message}`)
  return json.data
}

export async function sendToOpenDrive(imageUrl, fileName) {
  const { key, folderId } = await chrome.storage.local.get(['key', 'folderId'])
  const blob = await (await fetch(imageUrl)).blob()            // download the generated image
  if (blob.size > 4 * 1024 * 1024) throw new Error('Over 4 MB: use the chunked /api/v1/uploads flow')
  const form = new FormData()
  form.append('file', blob, fileName)                          // e.g. "P-0142_main.jpg"
  const file = await api('POST', `/api/v1/folders/${folderId}/files`, key, form)
  const link = await api('POST', `/api/v1/files/${file.id}/public-link`, key,
    JSON.stringify({ kind: 'raw' }), { 'Content-Type': 'application/json' })
  return link.url   // show it in the popup / copy it from there, then paste into Amazon
}
```

For files over 4 MB copy the chunked `upload()` function from `scripts/api-upload-example.mjs`.

## 6. Test it

```bash
OD_BASE_URL=https://open-drive.electroglobal.in OD_API_KEY=od_live_... OD_FOLDER_ID=<uuid> \
  node scripts/api-upload-example.mjs ./P-0142_main.jpg
```

Prints `{ fileId, name, url, sizeBytes, check }`; `check.status` 200 with `contentType: image/jpeg` means the link works
exactly as Amazon will fetch it. Automated tests: `src/server/api/public-link.test.ts`, `src/server/api/routes.test.ts`.

## 7. Errors and limits

| HTTP | `error.code` | Meaning / fix |
|---|---|---|
| 400 | VALIDATION | Bad body or id (e.g. `kind` not raw/image, chunk range wrong) |
| 401 | UNAUTHENTICATED | Missing, wrong, revoked or expired key |
| 403 | FORBIDDEN | Key lacks the scope, or the folder/file is outside the key's folders |
| 404 | NOT_FOUND | File/folder/upload does not exist |
| 409 | CONFLICT | Drive needs reconnecting, or chunks sent out of order |
| 413 | TOO_LARGE | Over 4 MB in one request → use `/api/v1/uploads` |
| 422 | UNPROCESSABLE | e.g. a link for a folder, or a file type the upload rules block |
| 429 | RATE_LIMITED | Over the key's per-minute budget — wait `Retry-After` seconds |

- Upload rules (allowed types, max size) are set by the owner in Settings → General and apply to the API too.
- Public `/r` links allow 300 requests per minute per IP (plenty for Amazon's fetcher).
- **Amazon image tips:** JPEG/PNG (TIFF/GIF also accepted), at least 1000 px on the longest side for zoom, main image on
  a pure white background. The `/r` URL ends with the real extension, which Amazon's upload sheets expect.
