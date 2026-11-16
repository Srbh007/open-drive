# Setting up the Open Drive API key in other websites and portals

Use this when another website, portal, script or automation tool should upload images to Open Drive and get permanent
raw links (`/r/<slug>/<name>.jpg`) for Amazon and similar. The calls themselves are described in `docs/api-guide.md`.

## The one rule: the key stays on a server

An API key can upload into its folder and make files public. Treat it like a password:

- Put it in the **server-side** settings of the other site (environment variable, secrets manager, `.env` that is not
  committed). Never in HTML, front-end JavaScript, a mobile app, a public repo, or a Google Sheet others can read.
- The Open Drive API does **not** allow calls from a web page in the visitor's browser (no CORS headers), on purpose.
  A site's browser code calls **its own server**, and that server calls Open Drive with the key.

```
Visitor's browser ──► Your portal's server (holds OPEN_DRIVE_API_KEY) ──► Open Drive API
                                   ▲
                       never the browser itself
```

## Step 1 — one key per website (in Open Drive)

Settings → API keys → **Create key**, signed in as the owner. Make a separate key for each site, so one can be revoked
without breaking the others.

| Field | What to choose |
|---|---|
| Name | The site, e.g. `Amazon listing portal`, `n8n automation` |
| Scopes | `files:write` + `links:create` (add `files:read` only if the site must list files) |
| Folders | Only the folder this site may use, e.g. `Amazon / Generated` |
| Expiry | 90 days by default — write the date down; rotate before it runs out |
| Rate limit | 120/min is plenty for one site |

Copy the key when it is shown (once). Get the folder id by opening the folder in Open Drive: the address ends in
`/drive/<driveId>/<folderId>`.

## Step 2 — put these three values in the other site's server settings

```bash
OPEN_DRIVE_URL=https://open-drive.electroglobal.in
OPEN_DRIVE_API_KEY=od_live_xxxxxxxx_...
OPEN_DRIVE_FOLDER_ID=<folder uuid>
```

| Where the site runs | Where secrets go |
|---|---|
| Vercel / Netlify | Project → Settings → Environment Variables (then redeploy) |
| Node / Python server, VPS | `.env` file next to the app (add `.env` to `.gitignore`) or the process manager's env |
| cPanel / PHP hosting | a config file outside `public_html`, or the host's environment settings |
| n8n | Credentials → **Header Auth** (name `Authorization`, value `Bearer od_live_...`) |
| Make / Zapier | the HTTP module's connection or a stored secret, not a plain text field in each step |
| Google Apps Script | Project settings → **Script properties** |

## Step 3 — call it from the server (pick your platform)

Each example uploads one image and returns its permanent raw link. Files over 4 MB need the chunked flow — copy
`upload()` from `scripts/api-upload-example.mjs`.

### Node.js / Next.js (route handler)

```js
// app/api/send-to-open-drive/route.js — your portal's browser code posts the image here
export async function POST(req) {
  const { OPEN_DRIVE_URL: base, OPEN_DRIVE_API_KEY: key, OPEN_DRIVE_FOLDER_ID: folder } = process.env
  const incoming = await req.formData()               // field "file" from your own page
  const form = new FormData()
  form.append('file', incoming.get('file'))
  const auth = { Authorization: `Bearer ${key}` }

  const up = await (await fetch(`${base}/api/v1/folders/${folder}/files`, { method: 'POST', headers: auth, body: form })).json()
  if (!up.success) return Response.json({ error: up.error.message }, { status: 502 })

  const link = await (await fetch(`${base}/api/v1/files/${up.data.id}/public-link`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'raw' }),
  })).json()
  if (!link.success) return Response.json({ error: link.error.message }, { status: 502 })
  return Response.json({ url: link.data.url })
}
```

### PHP (WordPress, WooCommerce, any PHP site)

```php
<?php
function open_drive_upload(string $path): string {
  $base = getenv('OPEN_DRIVE_URL'); $key = getenv('OPEN_DRIVE_API_KEY'); $folder = getenv('OPEN_DRIVE_FOLDER_ID');
  $call = function (string $url, $body, array $headers) use ($key) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_RETURNTRANSFER => true,
      CURLOPT_HTTPHEADER => array_merge(["Authorization: Bearer $key"], $headers)]);
    $json = json_decode(curl_exec($ch), true); curl_close($ch);
    if (empty($json['success'])) throw new RuntimeException($json['error']['message'] ?? 'Open Drive error');
    return $json['data'];
  };
  $file = $call("$base/api/v1/folders/$folder/files", ['file' => new CURLFile($path)], []);
  $link = $call("$base/api/v1/files/{$file['id']}/public-link", json_encode(['kind' => 'raw']), ['Content-Type: application/json']);
  return $link['url'];
}
```

### Python

```python
import os, requests

def open_drive_upload(path: str) -> str:
    base, key, folder = os.environ["OPEN_DRIVE_URL"], os.environ["OPEN_DRIVE_API_KEY"], os.environ["OPEN_DRIVE_FOLDER_ID"]
    auth = {"Authorization": f"Bearer {key}"}
    with open(path, "rb") as f:
        up = requests.post(f"{base}/api/v1/folders/{folder}/files", headers=auth, files={"file": f}, timeout=60).json()
    if not up["success"]:
        raise RuntimeError(up["error"]["message"])
    link = requests.post(f"{base}/api/v1/files/{up['data']['id']}/public-link", headers=auth, json={"kind": "raw"}, timeout=30).json()
    if not link["success"]:
        raise RuntimeError(link["error"]["message"])
    return link["data"]["url"]
```

### n8n (no code)

1. **HTTP Request** node — Method `POST`, URL `https://open-drive.electroglobal.in/api/v1/folders/<folderId>/files`,
   Authentication: the Header Auth credential, Body: **Form-Data**, parameter type *n8n Binary File*, name `file`,
   input field = the binary property holding the image (e.g. `data`).
2. **HTTP Request** node — Method `POST`, URL `…/api/v1/files/{{ $json.data.id }}/public-link`, same credential,
   Body JSON `{ "kind": "raw" }`.
3. The link is in `{{ $json.data.url }}` — write it to your sheet, Amazon feed, etc.

Make and Zapier work the same way: an HTTP "multipart/form-data" step with field `file`, then a JSON POST step.

### Google Apps Script (e.g. from a Google Sheet)

```js
function openDriveUpload(imageUrl, fileName) {
  const p = PropertiesService.getScriptProperties()
  const base = p.getProperty('OPEN_DRIVE_URL'), key = p.getProperty('OPEN_DRIVE_API_KEY'), folder = p.getProperty('OPEN_DRIVE_FOLDER_ID')
  const blob = UrlFetchApp.fetch(imageUrl).getBlob().setName(fileName)
  const auth = { Authorization: 'Bearer ' + key }
  const up = JSON.parse(UrlFetchApp.fetch(`${base}/api/v1/folders/${folder}/files`, { method: 'post', headers: auth, payload: { file: blob } }))
  const link = JSON.parse(UrlFetchApp.fetch(`${base}/api/v1/files/${up.data.id}/public-link`, {
    method: 'post', headers: auth, contentType: 'application/json', payload: JSON.stringify({ kind: 'raw' }) }))
  return link.data.url
}
```

### Browser extension

Use the extension's background service worker (it is not limited by CORS) and keep the key in
`chrome.storage.local`. Full example: `docs/api-guide.md` §5.

## Step 4 — test before going live

From any computer with Node 22:

```bash
OD_BASE_URL=https://open-drive.electroglobal.in OD_API_KEY=od_live_... OD_FOLDER_ID=<uuid> node scripts/api-upload-example.mjs ./test.jpg
```

`"check": {"status": 200, "contentType": "image/jpeg"}` in the output means the key, folder and link all work. Then run
the same upload from the new site and open the returned `url` in a private browser window.

## Step 5 — keep it safe over time

- Settings → API keys → **Usage** shows each key's recent calls; unknown activity → **Revoke**.
- Before expiry: **Rotate**, paste the new key into the site's settings, redeploy the site.
- A site no longer used: revoke its key.
- Links made by a key stay working after the key is revoked; turn individual links off on the **Links** page.

## Troubleshooting

| Symptom | Cause → fix |
|---|---|
| Browser console: "blocked by CORS policy" | The call is made from the web page. Move it to the site's server (Step 3). |
| 401 UNAUTHENTICATED | Key mistyped, missing `Bearer `, revoked or expired → check the env value, rotate if needed |
| 403 FORBIDDEN "lacks the … scope" | Add `files:write` / `links:create` to the key |
| 403 FORBIDDEN "cannot reach this folder" | `OPEN_DRIVE_FOLDER_ID` is not one of the key's folders |
| 413 TOO_LARGE | File over 4 MB in one request → chunked upload |
| 422 UNPROCESSABLE | File type or size blocked by the upload rules (Settings → General) |
| 429 RATE_LIMITED | Too many calls per minute → wait `Retry-After` seconds, or raise the key's limit |
| 409 CONFLICT "needs to be reconnected" | The Google Drive behind the folder lost access → reconnect it in Settings |
