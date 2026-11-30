# Architecture · Open Drive · v2.0

Nov 9, 2026 · Owner: CTO · Matches `prd.md` v2.0. Any route or object not written here doesn't exist yet.

## 1. System map

```mermaid
flowchart LR
  U[Team browser / PWA] --> V
  G0[Guest: /s, /i links] --> V
  EG[EG Automation<br/>Bearer API key] --> V
  M[Meta / YouTube / LinkedIn<br/>fetchers] -->|/d signed link| V
  subgraph V[Vercel · one Next.js 15 project]
    P[App Router pages<br/>Explorer UI]
    A[/api/v1 route handlers/]
    D[/d raw download route/]
    C[Vercel Cron<br/>sync · webhooks · renew · cleanup]
  end
  A --> DB[(Supabase Postgres<br/>Drizzle ORM)]
  D --> DB
  C --> DB
  A --> R[(TTL store: memory + Postgres<br/>tokens · rate limits)]
  A --> GD[Google Drive API v3]
  D --> GD
  C --> GD
  GD -->|push notification| A
  C -->|signed webhooks| EG
  U -. resumable upload bytes .-> GD
```

| Box | Responsible for |
|---|---|
| App Router pages | Explorer UI, settings, team, public `/s/` page. Display and input only. |
| `/api/v1` handlers | Parse → resolve actor → authorise → call a `src/server` service → standard response. |
| `/d/[token]/[filename]` | Verify signed token, stream raw bytes from Google with Range. No session. |
| Vercel Cron | Hobby plan, two daily crons: `cleanup` 02:30 UTC (retention purge, and it also retries due webhook deliveries) and `watch-renew` 03:00 UTC. `sync` and `webhooks` have routes but no schedule: sync runs on Google push, webhooks in `after()` and in the daily cleanup. |
| Supabase Postgres | File index, users, teams, Drives, links, API keys, events, webhooks. Database only: no Supabase Auth, no Supabase Storage. |
| TTL store (`ttl-cache.ts`, `ratelimit.ts`) | Process memory over Postgres UNLOGGED tables `cache_entries` (encrypted Google access tokens) and `rate_limits` (fixed windows per IP / per key). Replaced Upstash in OD-130. |
| Google Drive | Stores every byte. Open Drive never keeps file contents. |

## 2. Responsibility rule

- **Frontend** (`src/app/**/page.tsx`, `src/components`): display, collect input, call `/api/v1` through `src/lib/api-client.ts`, loading/empty/error states. No permission logic, no size maths beyond formatting, no Google ids.
- **Backend** (`src/server`): all rules — roles, Drive access, key scopes and folder scope, link signing, upload type/size checks, postId parsing, event fan-out, checksum selection.
- Route handlers are thin: one `defineRoute()` call that wires schema → actor → service.

## 3. Folder structure

```
src/
  app/
    (portal)/                     Explorer shell and portal pages (dashboard, drive, upload, links, favorites, team, settings, settings/api-keys)
    login/ pending/ offline/      Auth pages
    s/[slug]/page.tsx             Public share-link page
    i/[slug]/route.ts             Public image bytes (CDN cached)
    r/[slug]/[filename]/route.ts  Public raw link bytes for any file (GET, HEAD)
    d/[token]/[filename]/route.ts Signed raw download (GET, HEAD)
    api/auth/[...nextauth]/       Auth.js (library-owned path, the only unversioned API)
    api/v1/**                     Every other API route (see §5)
    manifest.ts  robots.ts  layout.tsx  globals.css
  components/
    ui/                           shadcn/ui primitives
    explorer/                     AddressBar, CommandBar, NavPane, ItemsView, TilesView, IconsView, ListView, DetailsView, GalleryView, StatusBar, DetailsPane, ContextMenu, DropOverlay, EmptyState, icons/
    viewers/  upload/  admin/  files/  settings/  pwa/
  lib/                            Client-safe: api-client.ts, types.ts, format.ts, viewers.ts, file-kinds.ts, use-*.ts hooks
  server/                         'server-only' everywhere
    api/                          route.ts (defineRoute), response.ts, errors.ts, actor.ts, pagination.ts, request-log.ts
    db/                           index.ts (postgres-js → Supabase pooler), schema.ts
    google/                       oauth, tokens, drive, changes, upload, permissions, watch, limit
    services/                     api-files, api-keys, cron, drives (incl. dashboard), events, file-ops, items (browse/search/favorites/annotations), public-files, push, settings, share-links, signed-links, social, teams, uploads, users, webhooks, auth-credentials
    indexer.ts                    Google metadata → index rows + file events
    openapi.ts                    serves docs/openapi.json
    access.ts                     assertFileAccess / assertDriveAccess / assertDriveManager / manageableDriveIds / ledUserIds for both actor kinds
    folder-scope.ts               ancestor / descendant CTEs, path builder
    ssrf.ts  crypto.ts  ratelimit.ts  ttl-cache.ts  audit.ts  log.ts  sync.ts  auth.ts  password.ts
  styles/tokens.css               Design tokens (light + dark)
  env.ts  middleware.ts
drizzle/                          SQL migrations (generated, never edited after apply)
docs/                             prd, architecture, rules, design, performance, task, memory, openapi.json
scripts/                          check-rules.mjs (CI rule checks), acceptance.sh (live EG acceptance tests)
src/test/                         PGlite test database + fixtures
e2e/                              Playwright
```

## 4. Data models

`links.kind` enum gains `raw` (public raw link, prd F23).

Existing tables (unchanged unless noted): `users`, `drive_accounts`, `user_drive_access`, `annotations`, `links` (share links), `sync_state`, `audit_log`, `settings`. Full column lists live in `src/server/db/schema.ts`; changes below.

### files (changed)

| Field | Type | Rules | Notes |
|---|---|---|---|
| id | uuid | pk | Public id for files **and** folders. Stable across rename/move (row keyed on drive + Google id). |
| drive_account_id | uuid | fk drive_accounts, cascade | |
| provider_file_id | text | unique with drive_account_id | Google id. Never leaves the server. |
| parent_provider_id | text | null | Google id of parent |
| name, title, mime_type, is_folder, size, has_thumbnail, web_view_link, width, height, duration_ms, modified_at, version, trashed | | as v1 | |
| **created_at** | timestamptz | null | Drive `createdTime` |
| **checksum_sha256** | text | null | Drive `sha256Checksum` (binary files only) |
| **checksum_md5** | text | null | Drive `md5Checksum` |
| **description** | text | null | Drive `description` |
| **post_id** | text | null | Parsed from `<POST-ID>_<platform>_<n>.<ext>` |

Indexes: (drive_account_id, provider_file_id) unique · (drive_account_id, parent_provider_id, trashed) · (modified_at) · **(drive_account_id, parent_provider_id, is_folder, name)** for sorted browse · **(post_id) where not null** · trigram on lower(coalesce(title,name)).

### api_keys (new)

| Field | Type | Rules | Notes |
|---|---|---|---|
| id | uuid | pk | |
| name | text | not null, 1–80 chars | |
| prefix | text | unique, 8 chars [a-z0-9] | Visible part `od_live_<prefix>_…` |
| secret_hash | text | not null | hex SHA-256(secret + `API_KEY_PEPPER`) |
| scopes | text[] | not null, ⊆ {files:read, files:write, links:create, webhooks:manage} | |
| folder_ids | uuid[] | not null, ≥ 1 | Folder rows in `files`; the key reaches these and their descendants only |
| rate_limit_per_min | integer | default 120, 1–1000 | |
| created_by | uuid | fk users | |
| created_at, expires_at, last_used_at, revoked_at | timestamptz | expires_at default now()+90 d | |

Indexes: prefix (unique) · created_at.

### api_request_log (new) — 30-day retention

| Field | Type | Notes |
|---|---|---|
| id | bigserial pk | |
| api_key_id | uuid fk api_keys cascade | |
| method, route | text | route is the template (`/api/v1/files/:id`), never the raw URL or query |
| status, duration_ms | integer | |
| ip | text | |
| at | timestamptz default now() | |

Indexes: (api_key_id, at desc) · (at).

### file_events (new) — 90-day retention; id is the changes cursor

| Field | Type | Notes |
|---|---|---|
| id | bigserial pk | Monotonic cursor |
| drive_account_id | uuid fk cascade | |
| file_id | uuid null, fk files on delete set null | |
| provider_file_id, parent_provider_id | text | Snapshot so deletes stay scoped after the row is gone |
| type | text check in (created, updated, deleted) | Rename/move/trash are `updated`/`deleted` with details in `data` |
| data | jsonb | The `File` object at event time (for webhooks) |
| at | timestamptz default now() | |

Indexes: (drive_account_id, id) · (at).

### webhooks (new)

| Field | Type | Notes |
|---|---|---|
| id | uuid pk | |
| url | text | https only; SSRF-checked on create and before each delivery |
| secret_enc | text | AES-256-GCM; shown once at create |
| events | text[] | ⊆ {file.created, file.updated, file.deleted} |
| folder_id | uuid fk files | Scope; deliveries only for files in this folder tree |
| created_by_user / created_by_key | uuid null | exactly one set |
| active | boolean default true | |
| created_at | timestamptz | |

Index: (active, folder_id).

### webhook_deliveries (new) — delivered/failed rows kept 7 days

| Field | Type | Notes |
|---|---|---|
| id | uuid pk | Also the payload `id` (receiver dedupes on it) |
| webhook_id | uuid fk cascade | |
| event_id | bigint fk file_events set null | |
| payload | jsonb | `{ id, event, occurredAt, data: File }` |
| state | text check in (pending, delivered, failed) | |
| attempts | integer default 0 | |
| next_attempt_at | timestamptz | Backoff 1, 2, 5, 15, 30 min, then hourly; failed after 24 h |
| last_status, last_error | integer, text | |
| created_at, delivered_at | timestamptz | |

Indexes: (next_attempt_at) where state = 'pending' · (webhook_id, created_at desc).

### user_folder_access (new, prd F24)

| Field | Type | Rules | Notes |
|---|---|---|---|
| user_id | uuid | pk part, fk users cascade | |
| folder_id | uuid | pk part, fk files cascade | Must be a folder row; deleting the folder removes the grant |
| can_edit | boolean | default false | The only edit right a grant gives; roles do not cap it |
| granted_by | uuid | fk users | |
| granted_at | timestamptz | default now() | |

Index: (folder_id). Effective right on a row = strongest of {whole-Drive grant on its Drive, any folder grant whose folder is the row or an ancestor of it}. A trashed granted folder grants nothing (`loadFileForActor` never returns trashed rows).

### users (changed, v3)

| Field | Type | Rules | Notes |
|---|---|---|---|
| role | enum `user_role` | not null, default `user` | `user` · `admin` · `owner`. Migration maps old `viewer` and `editor` to `user` |
| google_sub | text | null, unique | Null for password-only accounts |

`drive_accounts.created_by` is the Drive owner: the person who connected that Drive.

### teams (new, v3)

| Field | Type | Rules | Notes |
|---|---|---|---|
| id | uuid | pk | |
| name | text | not null, 1–80 chars | |
| admin_id | uuid | fk users, restrict | The team lead; role `admin` |
| created_at | timestamptz | default now() | |

Index: (admin_id).

### team_members (new, v3)

| Field | Type | Rules | Notes |
|---|---|---|---|
| team_id | uuid | pk part, fk teams cascade | |
| user_id | uuid | pk part, fk users cascade | Role `user` only. One person may be in several teams |
| added_by | uuid | fk users, set null | |
| added_at | timestamptz | default now() | |

Index: (user_id).

### user_credentials (new, v3)

| Field | Type | Rules | Notes |
|---|---|---|---|
| user_id | uuid | pk, fk users cascade | |
| password_hash | text | not null | scrypt, `scrypt$16384$8$1$<salt>$<hash>` (`src/server/password.ts`) |
| updated_at | timestamptz | default now() | |

### user_favorites (new, v3)

| Field | Type | Rules | Notes |
|---|---|---|---|
| user_id | uuid | pk part, fk users cascade | |
| file_id | uuid | pk part, fk files cascade | |
| created_at | timestamptz | default now() | |

Index: (file_id). Favorites are per person; captions and tags stay shared.

### annotations (changed, v3)

`favorite` is dropped. Its values were first copied to `user_favorites` for `annotations.updated_by`. Caption, description and tags stay shared.

### upload_sessions (new) — for the relay upload API

| Field | Type | Notes |
|---|---|---|
| id | uuid pk | `uploadId` |
| drive_account_id, folder_id | uuid fk | |
| name, mime_type | text | |
| size_bytes, received_bytes | bigint | |
| session_url_enc | text | Google resumable URL, encrypted, never returned |
| state | text check in (open, complete, failed, expired) | |
| file_id | uuid null | Set on complete |
| created_by_user / created_by_key | uuid null | exactly one |
| expires_at, created_at | timestamptz | 24 h |

Index: (state, expires_at).

### drive_watch_channels (new)

| Field | Type | Notes |
|---|---|---|
| drive_account_id | uuid pk fk cascade | One channel per Drive |
| channel_id | text unique | |
| resource_id | text | For `channels.stop` |
| token_hash | text | SHA-256 of the channel token Google echoes back |
| expires_at | timestamptz | Renewed when < 24 h left |

Relations: drive_accounts 1-n files · files 1-1 annotations · files 1-n links · api_keys 1-n api_request_log · webhooks 1-n webhook_deliveries · file_events 1-n webhook_deliveries · teams 1-n team_members · users 1-1 user_credentials · users 1-n user_favorites · files 1-n user_favorites · users 1-n teams (as admin).

## 5. API route map

**Standard response:** `{ success: true, data, error: null, meta }` or `{ success: false, data: null, error: { code, message }, meta: null }`. All inputs validated with Zod. Lists take `page` (≥ 1) and `limit` (1–100, default 50) and return `meta: { page, limit, total }`. Byte routes (`content`, `thumbnail`, `/d`, `/i`) return bytes, and errors as plain text with the right status.

**Auth column:** `S` = approved session (role noted) · `K:<scope>` = API key with scope + folder scope · `S|K` = either · `T` = signed token · `CRON` = `Authorization: Bearer CRON_SECRET` · `G` = Google channel token · `P` = public (rate-limited).

**Error codes:** `VALIDATION` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `NOT_FOUND` 404 · `CONFLICT` 409 · `GONE` 410 · `TOO_LARGE` 413 · `UNSUPPORTED_TYPE` 415 · `UNPROCESSABLE` 422 · `RATE_LIMITED` 429 (+ `Retry-After`) · `UPSTREAM_ERROR` 502 · `INTERNAL` 500.

### 5.1 EG Automation contract (frozen in `docs/openapi.json`)

| Method | Route | Auth | Request | Response `data` | Errors |
|---|---|---|---|---|---|
| GET | /api/v1/folders/:folderId | S \| K:files:read | – | `{ id, name, path, driveId, updatedAt }` | 403, 404 |
| GET | /api/v1/folders/:folderId/files | S \| K:files:read | `page, limit, modifiedSince (ISO), type (image\|video\|audio\|document\|other or a mime prefix), recursive (bool)` | `File[]` newest first; meta `{page,limit,total}` | 400, 403, 404 |
| GET | /api/v1/files/:fileId | S \| K:files:read | – | `File` | 403, 404 |
| POST | /api/v1/files/:fileId/links | S \| K:links:create | `{ expiresInSeconds? 60–86400 = 3600 }` | `{ url, expiresAt }` | 403, 404, 422 (folder or Google-native file) |
| POST | /api/v1/files/:fileId/public-link | S (edit right) \| K:links:create | `{ kind?: "raw" \| "image" = "raw" }` | `{ slug, kind, url, created, name }`: permanent `/r/<slug>/<name.ext>` or `/i/<slug>.<ext>`, same URL on repeat (docs/api-guide.md) | 403, 404, 422 (folder) |
| GET | /api/v1/folders/:folderId/changes | S \| K:files:read | `cursor? (string), limit ≤ 100` | `{ changes: [{ id, type, occurredAt, file }], nextCursor }` | 403, 404, 410 (cursor older than retention) |
| GET/POST | /api/v1/webhooks | S owner \| K:webhooks:manage | POST `{ url, events[], folderId }` | list (with `folderPath`) / `{ webhook, secret }` (secret once) | 400, 403, 422 |
| DELETE | /api/v1/webhooks/:id | S owner \| K:webhooks:manage (own) | – | `{ id }` | 403, 404 |
| POST | /api/v1/folders/:folderId/files | S (edit right) \| K:files:write | multipart `file` (≤ 4 MB), `name?` | `File` | 403, 413, 415, 422 |
| POST | /api/v1/uploads | S (edit right) \| K:files:write | `{ folderId, name, mimeType?, sizeBytes }` | `{ uploadId, chunkSize: 4194304, expiresAt }` | 403, 409, 413, 422 |
| PUT | /api/v1/uploads/:uploadId | creator | raw chunk ≤ 4 MiB, `Content-Range: bytes a-b/total` | `{ receivedBytes, complete }` | 400, 404, 409 |
| POST | /api/v1/uploads/:uploadId/complete | creator | `{ title? }` | `File` | 404, 409 |
| GET | /api/v1/openapi.json | P | – | OpenAPI document (not enveloped) | – |
| GET HEAD | /d/:token/:filename | T | `Range` | raw bytes 200/206 | 403 (bad/expired), 404, 416 |

**`File` object:** `{ id, name, path, mimeType, sizeBytes, checksum, checksumAlgorithm ("sha256"\|"md5"\|null), width, height, durationSeconds, thumbnailUrl, tags, description, postId, driveId, folderId, createdAt, updatedAt }`. `thumbnailUrl` is `/api/v1/files/:id/thumbnail` (send the same Bearer key) or null.

### 5.2 Portal routes (old `/api/*` → `/api/v1/*`)

| Method | Route | Auth | Purpose (was) |
|---|---|---|---|
| GET | /api/v1/me | S | Current user, role, `teams: { id, name }[]`, `hasPassword`, `signedInWithGoogle` (this session signed in with Google in the last 15 minutes) |
| PUT | /api/v1/me/password | S | Set or change own password `{ currentPassword?, newPassword }` (scrypt; current password required when one is set, except in a session that signed in with Google in the last 15 minutes: Google just proved who it is, owner decision D4; an older session gets 403 asking to sign in with Google again) |
| GET | /api/v1/drives | S | Visible Drives + quota + `canEdit` per Drive (`/api/drives`) |
| PATCH DELETE | /api/v1/drives/:id | S (Drive manager) | Label/colour; disconnect. Own Drives; admins also team members' Drives; owner all (`/api/drives/[id]`) |
| GET | /api/v1/drives/connect | S | Redirect to Google consent (`/api/connect/drive`) |
| GET | /api/v1/drives/connect/callback | state cookie | OAuth callback (`/api/connect/drive/callback`) — **update the Google redirect URI** |
| GET | /api/v1/drives/:id/items | S | Children of `parent` (or root): `parent, page, limit, sort, dir, foldersOnly` (`/api/folders`) |
| POST | /api/v1/folders | S (edit right) | New folder `{ driveId, parentId?, name }` |
| POST | /api/v1/folders/:folderId/social-setup | S admin | Create Inbox/Ready/Published/AI Generated |
| GET PATCH DELETE | /api/v1/files/:id | S (PATCH/DELETE edit right) | Details, rename/move/title, trash (`/api/files/[id]`) |
| POST | /api/v1/files/batch | S (edit right) | `{ action: "move"\|"copy"\|"trash", ids[] (≤ 100), targetFolderId? (null = Drive root) }` for cut/copy/paste and multi-delete (copy: files only, same Drive) |
| GET | /api/v1/files/:id/path | S | Breadcrumb `[{ id, name }]` top-level folder → folder, one request |
| GET | /api/v1/gallery | S | Every photo/video in visible Drives, newest first, paged (`drive?`) |
| POST | /api/v1/files/restore | S (edit right) | `{ ids[] }` — Undo for Delete (restore from Google trash) |
| POST | /api/v1/uploads/direct | S (edit right) | Portal upload: `{ driveAccountId, folderId?, replaceFileId?, name, mimeType, size }` → `{ sessionUrl }` (browser PUTs to Google) |
| POST | /api/v1/uploads/direct/complete | S (edit right) | `{ driveAccountId, providerFileId, title? }` → `{ file, linkUrl, imageLinkUrl, rawLinkUrl, … }` |
| GET PATCH | /api/v1/files/:id/annotations | S (PATCH edit right) | Caption, tags (shared); favorite is per user in `user_favorites` (`/api/files/[id]/annotations`) |
| POST | /api/v1/files/:id/google-edit | S (edit right) | Grant writer, return `webViewLink` |
| GET | /api/v1/files/:id/thumbnail | S \| K:files:read | Thumbnail bytes (`/api/thumb/[id]`) |
| GET | /api/v1/files/:id/content | S | Stream with Range (`/api/stream/[id]`). `?v=<version>&u=<userId>` (both matching) → `private, max-age=600` so the browser reuses prefetched bytes; otherwise `private, max-age=0` |
| GET | /api/v1/favorites | S | List own favorites (`/api/favorites`). Add/remove goes through `PATCH /files/:id/annotations` |
| GET | /api/v1/search | S | `q, type, drive, favorites, page, limit` (`/api/search`) |
| GET | /api/v1/dashboard | S | (`/api/dashboard`) |
| GET POST | /api/v1/share-links | S (edit right) | List / create `/s`, `/i` and `/r` links: `{ fileId, kind: edit\|view\|image\|raw }` → `{ slug, url }` (`/api/links`). `password` on `raw`/`image` → 422. A second request for a kind that already has a live link returns it; asking for a password or expiry that link lacks → 409 (expiry matches within one day) |
| PATCH DELETE | /api/v1/share-links/:slug | S owner, or creator with edit right on the file | Change expiry (audit `link.update`) / revoke (`/api/links/[slug]`) |
| GET | /api/v1/admin/users | S admin | Owner: all users; admin: members of their teams (`/api/admin/users`). People are created by signing in, not by this route |
| PATCH | /api/v1/admin/users/:id | S admin | Approve, suspend (admin: own team members only); role (owner only) |
| GET PUT | /api/v1/admin/users/:id/drive-access | S admin | Drives the caller can manage: owner all; admin own and team members' |
| GET PUT | /api/v1/admin/users/:id/folder-access | S admin | Folder grants `[{ folderId, canEdit }]` → `[{ folderId, name, path, driveId, driveLabel, canEdit }]` (prd F24) |
| PUT | /api/v1/admin/users/:id/password | S admin | Reset a forgotten password `{ newPassword }` → `{ reset: true }` (D4). Owner: anyone except the owner; admin: members of teams they lead (never admins). Raises the person's `session_version` (all their sessions end); audit `user.password_reset`; 10 per 10 min per caller |
| GET | /api/v1/teams | S admin or owner | Owner: every team; admin: teams they lead (`services/teams.ts`) |
| POST | /api/v1/teams | S owner | Create `{ name, adminId }` (adminId = approved user with role admin); 201 |
| PATCH DELETE | /api/v1/teams/:id | S owner | Rename, change admin / delete team |
| POST | /api/v1/teams/:id/members | S owner or the team's admin | Add `{ email }` (target must have role user); 201 |
| DELETE | /api/v1/teams/:id/members/:userId | S owner or the team's admin | Remove member |
| GET PATCH | /api/v1/settings | S (PATCH owner) | Link defaults, upload rules, view prefs |
| POST | /api/v1/share-links/bulk | S (edit right) | `{ fileIds[] (≤ 500), kind }` → `{ links: [{ fileId, name, url }], skipped: [{ fileId, name, reason }] }` (prd F25) |
| GET | /api/v1/appearance | S | Current platform theme `{ light, dark, font, radius }` (no secrets; also inlined into every page) |
| PUT | /api/v1/appearance | S owner | Save theme; validated (hex, font allow-list, radius, contrast); audited (prd F26) |
| GET POST | /api/v1/api-keys | S owner | List (with `folders: [{ id, name, path }]`) / create (secret once) |
| PATCH DELETE | /api/v1/api-keys/:id | S owner | Rename, folders, scopes / revoke |
| POST | /api/v1/api-keys/:id/rotate | S owner | New secret, old revoked |
| GET | /api/v1/api-keys/:id/usage | S owner | Last 100 request-log rows |

### 5.3 Public and system routes

| Method | Route | Auth | Purpose |
|---|---|---|---|
| GET | /s/:slug | P | Share page (unchanged path). Every public link (`/s`, `/i`, `/r`, guest upload) goes through `getLinkTarget` (`services/share-links.ts`): a link made by a member answers 410 once its creator is suspended or can no longer read the file (edit for upload links); owner-made and API-key links are exempt |
| GET | /i/:slug(.jpg) | P | Image bytes, `public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800` (a revoked link stops within a day; kept for existing product pages) |
| GET HEAD | /r/:slug/:filename | P (rate-limited) | **Public raw link** (prd F23): raw bytes for any file type, Range/206, Google-native files exported (docx/xlsx/pptx), `X-Robots-Tag: noindex`; always `private, no-store` (revoke is immediate); active types (html, svg, xml, js) forced to download; CSP `sandbox; default-src 'none'` on every byte route; revoked → 410 |
| GET | /api/v1/public/s/:slug/download | P + unlock cookie | (`/api/s/[slug]/download`) |
| POST | /api/v1/public/s/:slug/unlock | P | Password unlock |
| POST | /api/v1/public/s/:slug/upload-session · upload-complete | P edit link | Guest upload |
| GET | /api/v1/cron/sync · webhooks · watch-renew · cleanup | CRON | `vercel.json` (Hobby: daily only) schedules cleanup 02:30 UTC and watch-renew 03:00 UTC; sync and webhooks run on Google push and after() |
| POST | /api/v1/google/push | G | Drive push → sync that Drive |

**Compatibility decision:** the UI and API ship in one Vercel deployment, so old `/api/*` paths are removed in the same PR (no aliases). The service-worker cache name is bumped so installed PWAs reload. Public `/s/` and `/i/` URLs do not change.

## 6. Auth and sessions

- **Humans:** Auth.js v5 with two providers on one account: Google, and email + password (Credentials `id: password`; scrypt hash in `user_credentials`, `src/server/password.ts`). JWT session cookie (httpOnly, Secure, SameSite=Lax), 30-day rolling. Password sign-in is limited to 10 tries per 10 min per email and IP. The first Google sign-in with an address in `OWNER_EMAILS` creates the approved owner; password sign-up can never create or claim the owner (the owner signs in with Google first, then may add a password in Settings); any other new sign-in creates a `pending` user. The user row is re-read through a per-instance 10 s cache, so suspension and role changes apply within about 10 s. The session carries `via: 'google' | 'password' | 'demo'` and `viaAt` (how and when it signed in, set once at sign-in); within 15 minutes of a Google sign-in (`GOOGLE_REAUTH_MS`) `/me` returns `signedInWithGoogle: true` and the session may set a new password without the current one. A forgotten password is reset by the owner or a team admin (`PUT /api/v1/admin/users/:id/password`), or by the person signing in with Google and setting a new one.
- **Services:** `Authorization: Bearer od_live_<prefix>_<secret>`. Lookup by prefix, constant-time compare of SHA-256(secret + pepper), then revoked/expired checks, then the per-key rate limit. Keys are never accepted in query strings.
- **`resolveActor(req)`** (`src/server/api/actor.ts`) returns `{ kind: "user", user }` or `{ kind: "key", key }`. A route declares `auth: "session" | "key" | "either" | "public" | "cron"` and the scope it needs.
- **Access check** (`src/server/access.ts`, one function for all routes): user → own Drives + `user_drive_access` (whole Drives) + `user_folder_access` (folders and everything below them; prd F24); admin also gets the Drives of team members; owner sees all. Edit rights come from ownership and grants, never from the role alone (owner excepted); key → scope present **and** target is in, or under, one of `folder_ids`. The check uses a recursive CTE up the `parent_provider_id` chain inside the same Drive (depth ≤ 64). It always loads the row first and authorises the row's real Drive and parents, so a guessed id gives 404/403 (IDOR-safe).
- **Signed download tokens:** `base64url(fileId(16 bytes) ‖ exp(uint32) ‖ kid(1 byte))` + `.` + `base64url(HMAC-SHA256(DOWNLOAD_SIGNING_KEY, payload))[0..32]`. The signature covers file id + expiry. The filename segment is cosmetic and ignored for authorisation. A key change invalidates outstanding links (max 24 h).
- **Cron:** `Authorization: Bearer CRON_SECRET` (Vercel sends it).
- **Google push:** `X-Goog-Channel-ID` lookup + SHA-256 compare of `X-Goog-Channel-Token`.
- **Mutating session routes** check `Origin` equals `NEXT_PUBLIC_APP_URL` (CSRF).

| Role | Can call |
|---|---|
| user | GET portal routes for own and granted Drives and folders, favorites, search, signed links; edit (uploads, folders, rename/move/trash, share links, annotations, google-edit) only where the Drive is theirs or a grant has `can_edit` |
| admin | + members of teams they lead: approve, suspend, Drive and folder grants, the Drives of those members, add/remove members, social-setup |
| owner | + everything: all users and roles, teams, settings PATCH, appearance, api-keys, webhooks |
| key | Only routes in §5.1 matching its scopes, only inside its folders |

## 6a. Owner protection (server-only)

- The owner is whoever signs in with an address listed in `OWNER_EMAILS` (env, comma-separated): a Google-verified address only (password sign-up never creates or claims the owner). The check lives only in `src/server/auth.ts` (sign-in callback) and `src/server/services/auth-credentials.ts`; no frontend code knows the owner addresses, and the UI only ever sees `role`.
- The owner is promoted on every sign-in, can never be demoted, suspended or removed through any API (`services/users.ts` guards), and only the owner can set roles or create teams.
- Demo sign-in (local preview) exists only when `DEMO_LOGIN=1`, the app URL is `http://localhost`/`127.0.0.1`, and the code is not running on Vercel — three independent guards.

## 7. SEO data flow

Not applicable (private app). `robots.ts` disallows `/`; root layout sets `robots: noindex`; `/d`, `/i`, `/s` responses carry `X-Robots-Tag: noindex`.

## 8. State plan

- Server data: TanStack Query via `src/lib/api-client.ts` hooks. Cache times: drives 60 s · folder items 30 s (infinite query, 100 per page) · file details 30 s · search 10 s · settings 5 min · me 5 min. Mutations invalidate the affected folder keys.
- UI state: a small Zustand store `useExplorerStore` (view mode, sort, selection, clipboard {mode: cut|copy, ids}, panes open). View and sort persist to `localStorage`.

## 9. Error flow

Service throws `AppError(code, message)` → `defineRoute` catches → `fail()` envelope with status; Zod errors → `VALIDATION`; unknown errors → logged with request id → `INTERNAL` with a generic message. Client `api-client` throws `ApiError(code, message, status)`; components show "what happened + what to do" text from `src/lib/messages.ts`; `error.tsx` boundary per portal segment keeps the shell alive. Google errors never reach the client verbatim.

## 10. Integrations

| Integration | Direction | Auth | Retry / timeout | Down behaviour |
|---|---|---|---|---|
| Google Drive API | out | OAuth access token per Drive (TTL store, single-flight refresh) | Backoff 1–16 s, 5 tries on 403-rate/429/5xx; max 3 in flight per Drive; 30 s timeout (streams: no timeout, abort on client close) | Browsing works from the index; viewers show "Google is not responding, try again" |
| Google push | in `/api/v1/google/push` | Channel token | Fast 200, sync runs in `after()` | Cron sync every 5 min still runs |
| Webhooks to EG | out | HMAC `X-OpenDrive-Signature: t=<unix>,v1=<hex>` over `${t}.${body}`, `X-OpenDrive-Event-Id` | 10 s timeout; backoff 1, 2, 5, 15, 30 min then hourly for 24 h | Deliveries queue; failed after 24 h; visible in Settings → Webhooks |
| Supabase | out | `DATABASE_URL` (transaction pooler, port 6543, `prepare: false`) | postgres-js pool max 5 per function | 503 with "Service busy, retry" |
| TTL store (Postgres) | – | same DB connection | none | Token cache read/write errors are logged and skipped (refresh from Google); rate limiter errors fail closed for keys and public routes |

## 11. Environments and config

| Env | URL | Database | Notes |
|---|---|---|---|
| dev | http://localhost:3000 | Supabase project `open-drive-dev` | `.env.local` |
| preview/staging | Vercel preview URLs | Supabase branch or `open-drive-staging` | noindex (always) |
| production | `https://<domain>` (NEXT_PUBLIC_APP_URL) | Supabase `open-drive-prod` (ap-south-1) | Vercel Hobby, 2 daily crons |

Variables (all in `.env.example`, validated in `src/env.ts`): `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `DATABASE_URL`, `DATABASE_URL_DIRECT` (migrations, port 5432), `ENCRYPTION_KEY`, `CRON_SECRET`, `OWNER_EMAILS` (comma-separated), `CONTACT_EMAIL` (optional, empty = not set), `NEXT_PUBLIC_APP_URL`, `API_KEY_PEPPER`, `DOWNLOAD_SIGNING_KEY`. Secrets live only in Vercel env and `.env.local`.

Vercel settings: Fluid compute on; `/d/[token]/[filename]` `maxDuration = 800`; Firewall → custom rule "bypass challenge for path starts with `/d/`" (Meta's `facebookexternalhit` must never get a challenge); Attack Challenge Mode, if switched on, must keep that bypass.

## 12. AI components

None (see `prd.md` §7).

## 13. Diagrams

### Signed raw link (most important flow)

```mermaid
sequenceDiagram
  participant EG as EG Automation
  participant API as POST /api/v1/files/:id/links
  participant M as Meta fetcher
  participant D as GET /d/:token/:name
  participant G as Google Drive
  EG->>API: Bearer key, { expiresInSeconds: 3600 }
  API->>API: key valid · scope links:create · file in key folders · not folder/Google-native
  API-->>EG: { url: https://app/d/<token>/P-0142_ig_1.mp4, expiresAt }
  EG->>M: Graph API: video_url = url
  M->>D: GET (maybe Range: bytes=0-)
  D->>D: verify HMAC + expiry (else 403 text) · load file · Drive active
  D->>G: GET alt=media (+Range) with Drive token
  G-->>D: 200/206 stream
  D-->>M: 200/206 stream · Content-Type · Content-Length · Accept-Ranges · noindex
```

### New file → webhook

```mermaid
sequenceDiagram
  participant G as Google Drive
  participant P as /api/v1/google/push
  participant S as sync service
  participant E as file_events
  participant W as webhook worker (after() + cron 1 min)
  participant EG as EG Automation
  G->>P: change notification (channel token)
  P-->>G: 200 immediately
  P->>S: after(): incremental sync of that Drive
  S->>E: insert created/updated/deleted rows
  S->>W: enqueue deliveries for webhooks whose folder contains the file
  W->>EG: POST payload + X-OpenDrive-Signature
  EG-->>W: 2xx (else retry with backoff for 24 h)
```

### Feature → routes → models

| prd feature | Routes | Models |
|---|---|---|
| F1 | /api/auth/*, /api/v1/me, /api/v1/me/password, /api/v1/admin/users*, /api/v1/teams* | users, user_credentials, teams, team_members, audit_log |
| F2–F3 | /api/v1/drives*, /api/v1/admin/users/:id/drive-access | drive_accounts, user_drive_access, sync_state |
| F24 | /api/v1/admin/users/:id/folder-access; scoping in drives/:id/items, search, gallery, favorites, dashboard, files/:id/path | user_folder_access |
| F4, F21 | /api/v1/cron/sync, /api/v1/google/push, /api/v1/cron/watch-renew | files, sync_state, drive_watch_channels, file_events |
| F5–F6 | /api/v1/files/:id/content, thumbnail, google-edit | files |
| F7 | /api/v1/uploads/direct, /api/v1/uploads/direct/complete | files |
| F8 | /api/v1/share-links*, /s, /i, /api/v1/public/s/* | links |
| F23 | /api/v1/share-links (kind raw), /r/:slug/:filename | links (kind `raw`) |
| F9 | /api/v1/dashboard, search, favorites, annotations | annotations, user_favorites, files |
| F10–F13 | /api/v1/drives/:id/items, /api/v1/folders, /api/v1/files/batch, /api/v1/files/:id | files, file_events |
| F14 | /api/v1/api-keys* | api_keys, api_request_log |
| F15 | /api/v1/folders/:id, /folders/:id/files, /files/:id | files, annotations |
| F16 | /api/v1/files/:id/links, /d/:token/:filename | files |
| F17 | /api/v1/folders/:id/changes | file_events |
| F18 | /api/v1/webhooks*, /api/v1/cron/webhooks | webhooks, webhook_deliveries |
| F19 | /api/v1/folders/:id/files (POST), /api/v1/uploads* (relay) | upload_sessions, files |
| F20 | /api/v1/folders/:id/social-setup | files (post_id) |
| F22 | /api/v1/openapi.json | – |

## OD-137 · Smart storage (built, 30 Nov 2026)
Automatic Drive choice, custom folders merged across Drives, ZIP download built in the browser, search with Drive + path. Tables `custom_folders`, `custom_folder_parts`, `upload_reservations`, column `drive_accounts.in_pool` (migration 0006). Contract for builders: `docs/spec-od137-smart-storage.md`.

Routes: `GET /api/v1/storage/pool`, `POST /api/v1/uploads/plan` (201), `DELETE /api/v1/uploads/plan/{placementId}`, `GET|POST /api/v1/custom-folders`, `GET|PATCH|DELETE /api/v1/custom-folders/{id}`, `GET /api/v1/custom-folders/{id}/items`, `GET /api/v1/custom-folders/{id}/manifest`, `GET /api/v1/folders/{id}/manifest`; `POST /uploads/direct/complete` + `placementId`, `size`; `PATCH /drives/{id}` + `inPool`. All session-auth. (openapi.json lists all but the DELETE plan route: its folder is `[placementId]`, which `openapi.test.ts` cannot map.)

**Pool.** A person's pool = Drives that are active, `in_pool = true` (per-Drive switch) and on which they have whole-Drive write; folder-only grants never take automatic uploads. Free space = quota − active reservations (`expires_at > now`); null total = unlimited.

**Two modes (`POST /uploads/plan`).**
- `whole` (a project): every file on one Drive, real folders created once each, parents first, reusing an existing same-name child. `targetFolderId` pins that folder's Drive (write needed; may be outside the pool). Without it: if all files sit under one top-level folder that already exists at the root of exactly one pool Drive, the project is pinned there; on several Drives → 400 "choose the folder"; otherwise round robin picks the first Drive that fits the whole total. Placed at the Drive root.
- `spread` (custom folder): each file takes its own Drive by round robin (pointer advances per file, earlier picks use up free space). Directories in paths become custom subfolders.
- No Drive fits → 422 "too big for any one Drive" (with the largest free size); empty pool → 409. Limits: ≤ 5000 files, ≤ 500 distinct directories, depth ≤ 64, unique valid paths; `maxDuration = 300` on the plan route because big trees create many Google folders. Audit `upload.plan`.

**Round robin.** Pointer = Postgres `cache_entries` key `rr:<userId>` (30 days), read and written inside the reservation transaction (never the memory layer, so every server agrees). Order = pool Drives by `created_at`, then id, starting after the last used. No safety margin: a file fits when free ≥ its size.

**Reservations.** One transaction: lock the Drive rows `FOR UPDATE` (sorted ids), read pointer and reservations, choose, insert one `upload_reservations` row per (placementId, Drive) with `expires_at = now + 24 h`, save pointer. If creating folders afterwards fails, the rows are deleted and the pointer put back (only when still ours). Release: `completeDirect` calls `releaseReservation` per finished file, which in one transaction subtracts its bytes from the reservation, **adds them to `drive_accounts.quota_used`**, deletes rows at 0 and bumps the cached quota; a failure is logged, never fails the upload. `DELETE /uploads/plan/{placementId}` gives back what is left of the caller's own plan; the daily purge cron removes expired rows (its failure never fails the purge). Quota freshness: `quota:<driveId>` TTL key 60 s, else Google `about`, which also rewrites `quota_used/quota_total`; Google failure → stored values.

**Existing project / transaction rule.** Code inside `db.transaction` uses only `tx`; calling helpers on the global `db` there can exhaust the 5-connection pool and deadlock.

**Custom folders.** Visible to the creator and the owner role (others get 404). Creating one writes only the DB row; a part folder on a Drive is made on first upload to it, **always as a new folder** (never adopting a same-name folder of the person's own), at the Drive root, or inside its parent's part on that Drive for subfolders. `custom_folders.parent_id` cascades, so deleting a folder removes its subtree and part records; files stay in their Drives. Rename also renames part folders in Google, best effort. Items listing: one query over (Drive, parent) pairs of the parts, filtered by `visibleFilesSql`, sort name|modifiedAt|size|type, ≤ 100 per page. Search and listings return `driveLabel` and `path` computed for the whole page in one query.

**Manifest (`/folders/{id}/manifest`, `/custom-folders/{id}/manifest`).** Recursive (depth ≤ 64), paged (limit ≤ 1000). Segments are cleaned for Windows (illegal characters → `_`, trailing dots/spaces cut, reserved device names prefixed `_`). Google Docs/Sheets/Slides get `exportExt` docx/xlsx/pptx (drawings png) added to the name; other Google-native types are skipped. Clashes (case-insensitive) become `name (1).ext`; a numbered name that still clashes gets `~<8-char id>`; names are fixed for the whole tree before paging so they are unique across pages. Real-folder paths are relative to the folder (the UI adds its name).

**ZIP in the browser (`src/lib/zip-download.ts`).** The UI pages the manifest, then `client-zip` (loaded on first use) streams the archive (ZIP64 when needed); bytes come from `GET /api/v1/files/{id}/content` (Google-native as Office exports). Files over 64 MB are fetched in consecutive 64 MB Range requests. Chromium browsers write straight to disk through the save picker; others build a Blob in memory, capped at 2 GB.

## OD-138 · Automatic Drive sync + uploads that survive navigation (doc first, 30 Nov 2026)
Without a 5-minute cron (Hobby plan), sync runs on demand: first scan right after connecting, `after()` kicks from `GET /drives` and Drive listings when a Drive is older than 2 min (TTL key `sync-kick:<driveId>` 120 s), unfinished scans continue themselves via `GET /api/v1/cron/sync?drive=<id>` (cron secret), push channel opened as soon as the first scan finishes, daily cleanup also syncs all Drives. New `POST /api/v1/drives/sync` (Sync button). `GET /drives` adds `isSyncing`. Upload queue lives in the portal layout (UploadsProvider + UploadDock). Contract: `docs/spec-od138-sync-uploads.md`.
