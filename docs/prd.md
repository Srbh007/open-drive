# PRD · Open Drive · v2.0

Nov 9, 2026 · Owner: Product · Approved by: Saurabh Sharma (CEO) · Replaces PRD v1.0 (Oct 31, 2026)

Open Drive is a private web portal for the Electro Global team. It joins any number of Google Drive accounts into one screen that looks and works like Windows 11 File Explorer. v2.0 adds a versioned public API so other company systems (first: **EG Automation**) can find media, read file details and hand social platforms a raw download link.

---

## 1. Problem and users

**Problem.** Team files are spread across several Google Drive accounts. Today people switch accounts in the browser, cannot search across Drives, and cannot give a product page or a social platform a clean link to a file. EG Automation needs a machine API to pick up new media and publish it to Meta, YouTube and LinkedIn; Google Drive share links return HTML pages, not raw bytes, so Meta cannot use them.

**Users and roles**

| Role | Who | Notes |
|---|---|---|
| owner | The `OWNER_EMAILS` accounts (sharmasaurabh2604@gmail.com, saurabh.electroglobal@gmail.com) | Auto-approved on first sign-in; cannot be demoted; everything, incl. platform settings, API keys, webhooks |
| admin | Team leads, made by the owner | Leads teams; sees and edits the Drives of its team members and manages those members; cannot change roles |
| user | Every other approved person | Connects own Drives; sees and edits own Drives and granted Drives or folders |
| guest | No login | Opens `/s/` share links and `/i/` image links only |
| service (API key) | EG Automation and future systems | Only the scopes and folders on its key |

## 2. Goals and success metrics

| Goal | Metric | Target | Measured in |
|---|---|---|---|
| One place for every Drive | Drives connected and browsable | All company Drives (≥ 3) by launch | Dashboard |
| Feels like Windows Explorer | Team members who can find, copy and share a file without help | 100 % of 5 testers in the usability check | Launch check |
| Fast browsing | Folder open p95 | < 300 ms | API logs |
| Automation can publish | Instagram reel published with an Open Drive signed link | Passes the joint test | Acceptance test 4 |
| New media found fast | Time from upload to `file.created` webhook | < 1 min (uploads through Open Drive); < 2 min (direct in Drive, via push) | Webhook delivery log |
| Safe API | Cross-folder (IDOR) and expired-link tests | 0 failures | CI |

## 3. Features (user stories)

### Existing features (built in v1, kept; acceptance re-tested after the refactor)

**F1. Sign-in and approval.** As a team member, I sign in with Google or with email and password, and wait for the owner to approve me, so only known people get in.
- [ ] Given a new account, when it signs in, then it sees "Waiting for approval" and every data API returns 403.
- [ ] Given an address in `OWNER_EMAILS`, when it signs in the first time (Google, or email and password when no account exists yet), then it is owner and approved.
- [ ] Given a suspended user, when they make any request, then they are signed out.
Priority: Must (exists)

**F2. Connect Drives from the website.** As an approved user, I click **Settings → Drives → Connect Drive**, choose my Google account and see it appear as a disk in the navigation pane, so I never touch server config to add storage.
- [ ] Given I connect N accounts, then N disks show with used / total storage from Google.
- [ ] Given a Drive's Google grant expires, then its disk shows "Reconnect" and a Reconnect button works.
- [ ] Disconnect revokes the token at Google and removes that Drive's index.
- [ ] Loading: "Connecting…"; error: "Google did not allow access. Try again."
Priority: Must (exists)

**F3. Per-user Drive visibility.** As the owner, or the admin of the user's team, I choose which Drives that user sees and whether they can edit there.
- [ ] A user's tree, search, dashboard and upload picker show only assigned Drives; a guessed id returns 403.
Priority: Must (exists)

**F4. Index and sync.** Changes made directly in Google Drive appear in Open Drive.
- [ ] Given a file is renamed in Google Drive, then the new name shows within 5 min (cron) or ~1 min (push, F21).
Priority: Must (exists)

**F5. Viewers.** Images, video (seekable), PDF, Word, Excel (read-only grid), code. Anything else offers Download.
- [ ] A 1 GB MP4 starts in about 2 s and seeks (HTTP 206).
Priority: Must (exists)

**F6. Edit in Google.** Word/Excel/PowerPoint and Google files open editable in Google in a new tab.
Priority: Must (exists)

**F7. Upload page.** Bulk drag-drop upload, resumable, straight from browser to Google; product title per file; copy link / image link / delete per row.
Priority: Must (exists)

**F8. Share links (`/s/`) and image links (`/i/…jpg`).** Anyone with the link can view (and, for edit links, upload/replace) without login; image links work inside `<img>` on product pages.
- [ ] Revoked or expired → 410. Google file ids never appear in links.
Priority: Must (exists)

**F9. Dashboard, search, captions/tags/favorites, installable PWA.** As built in v1.
Priority: Must (exists)

### New in v2.0: Windows 11 Explorer interface

**F10. Explorer layout.** As a team member, I get a screen laid out like Windows 11 File Explorer, so I already know how to use it.
- [ ] Address row: Back, Forward, Up, Refresh, a breadcrumb address bar with chevrons (each crumb opens a list of sibling folders; Ctrl+L turns it into an editable path), and a search box on the right ("Search *<folder>*").
- [ ] Command bar: **New ▾** (Folder, Upload files, Upload folder), Cut, Copy, Paste, Rename, Share (copy link), Delete, **Sort ▾**, **View ▾**, **… ▾** (Copy image link, Edit in Google, Properties, Select all, Invert selection). Buttons that do not apply to the selection are disabled.
- [ ] Navigation pane: Home, Gallery, pinned items (Dashboard, Upload, Links, Favorites), then **This PC** listing each connected Drive as a disk with label, account and storage bar; folders expand with chevrons; admins also see Team, and the owner also sees Settings.
- [ ] Status bar: "58 items | 1 item selected | 441 KB".
- [ ] Details/Preview pane toggle on the right of the command bar.
- [ ] Light and dark themes; dark matches the owner's screenshot.
- [ ] Loading shows skeleton tiles; an empty folder shows "This folder is empty" with an Upload button; an error shows a banner with Retry.
Priority: Must

**F11. Views and sorting.** Tiles (default), Extra large icons, Large icons, Medium icons, List, Details, Gallery; sort by Name, Date modified, Type, Size; folders first.
- [ ] Tiles show icon or thumbnail + name + type + size (e.g. "egpt.zip · ZIP archive · 441 KB").
- [ ] The chosen view and sort are remembered per user (per folder not required).
- [ ] A 5,000-item folder scrolls smoothly (virtualised, paged 100 at a time).
Priority: Must

**F12. Clipboard and keyboard.** Ctrl+X / Ctrl+C / Ctrl+V cut/copy/paste between folders (same Drive = move; across Drives = copy), F2 rename, Delete to trash with Undo, Ctrl+Shift+N new folder, Alt+← / Alt+→ / Alt+↑, Ctrl+A, Ctrl+F or Ctrl+E search, Enter open, Space preview, Esc clear.
- [ ] Given I cut two files and paste into another folder of the same Drive, then they move and both folders refresh.
- [ ] Given I paste into a Drive where I have no edit right, then Paste is disabled with the tooltip "You can't edit this Drive".
Priority: Must (copy across Drives: Should)

**F13. New folder.** As a user with edit rights, I create a folder from New ▾ or the empty-space right-click menu.
Priority: Must

### New in v2.0: EG Automation API (from "Open Drive · Changes Needed for EG Automation v0.1")

**F14. API keys.** As the owner, I create an API key in **Settings → API keys** with a name, scopes (`files:read`, `files:write`, `links:create`, `webhooks:manage`), one or more folders and an expiry, so a system gets only what it needs.
- [ ] The key is shown once with a Copy button and a warning; afterwards only its prefix is visible.
- [ ] Revoke stops the key on its next request (401). Rotate issues a new secret and revokes the old one.
- [ ] A key used on a folder it was not created for gets 403, also when the id is guessed.
- [ ] 121 requests in one minute → the 121st gets 429 with `Retry-After`.
- [ ] Each call is logged (key id, route, status, time); the key itself is never stored or logged.
- [ ] Empty state: "No API keys yet. Create one to let another system use Open Drive."
Priority: Must

**F15. Read API.** As EG Automation, I read folder details, list files (newest first, `modifiedSince`, `type`, `recursive`, `page`, `limit` ≤ 100) and read one file's details including mimeType, size, SHA-256 checksum, width, height, duration, thumbnail URL, tags, description and postId.
Priority: Must

**F16. Signed raw download links.** As EG Automation, I ask for a temporary link (`expiresInSeconds` 60–86400, default 3600) and give it to Meta/YouTube/LinkedIn.
- [ ] `curl -I` returns 200, the right `Content-Type`, `Content-Length` and `Accept-Ranges: bytes`; a Range request returns 206.
- [ ] No login, cookies, HTML page or challenge on the link; URL ends with the real file name and extension.
- [ ] After expiry, or if any character of the token is changed, the link returns plain 403.
- [ ] Links carry `X-Robots-Tag: noindex`; a 1 GB file downloads completely.
Priority: Must

**F17. Changes feed.** `GET /api/v1/folders/:id/changes?cursor=` returns created/updated/deleted events since the cursor.
Priority: Should

**F18. Webhooks.** As the owner (or a key with `webhooks:manage`), I register an HTTPS URL for `file.created`, `file.updated`, `file.deleted` on a folder. Each delivery is signed (HMAC-SHA256 with timestamp) and retried with backoff for 24 h.
- [ ] Uploading a file through Open Drive into the folder delivers `file.created` within 1 min.
- [ ] URLs that are not HTTPS or that resolve to private/internal addresses are refused.
Priority: Should

**F19. Upload API.** As EG Automation, I save generated thumbnails and images back: small files (≤ 4 MB) in one multipart request; large files through a resumable upload session.
- [ ] Type and size rules from Settings apply; executables are refused (422).
Priority: Should

**F20. Social content folder conventions.** Owner can create the standard `Social Content/{Inbox, Ready, Published, AI Generated}` folders in one click; files named `<POST-ID>_<platform>_<n>.<ext>` (e.g. `P-0142_ig_1.mp4`) get `postId = P-0142`; a `postId:` tag also works.
Priority: Should

**F21. Near real-time sync.** Google Drive push notifications trigger a sync of the changed Drive, so direct Drive uploads appear within about a minute.
Priority: Should

**F23. Public raw links ("Anyone with the link").** As a user with edit rights, I click **Share ▾ → Copy raw link** on any file and get a permanent public URL that ends with the real file name and extension (e.g. `https://<domain>/r/<code>/banner.jpg`, `song.mp3`, `report.xlsx`, `data.csv`), so I can paste it into product listings, spreadsheets, configs and other tools.
- [ ] Anyone opening the URL (browser, `curl`, another server) gets the **raw bytes** with the right `Content-Type` and `Content-Length`: no login, no HTML page.
- [ ] Video and audio links support Range (206), so they play and seek in a browser or `<video>` tag.
- [ ] Google Docs/Sheets/Slides are exported on the fly as `.docx` / `.xlsx` / `.pptx`; folders cannot get a raw link.
- [ ] One link per file (the same link is returned on every click); **Revoke** in Links or the file's menu makes it return 410 immediately; a new link gets a new code.
- [ ] Rate-limited per IP (300 requests/min); `X-Robots-Tag: noindex`.
- [ ] The file name in the URL is cosmetic: changing it still serves the same file; changing the code returns 404.
- [ ] Empty state on Links page: "No raw links yet. Use Share → Copy raw link on any file."
Priority: Must

**F22. API documentation.** An OpenAPI 3.1 file (`docs/openapi.json`, served at `/api/v1/openapi.json`) is the fixed contract EG Automation builds against.
Priority: Must

**F24. Per-folder access for people.** As the owner, or the admin of a person's team, I give that person access to **specific folders** (not only whole Drives), each with *can view* or *can edit*, so a freelancer or department sees only the folders meant for them.
- [ ] Given Ravi has a folder grant on `Marketing ▸ Social Content`, when he signs in and opens This PC, then he sees the Marketing disk; opening it shows only `Social Content` (no other folders or loose files of that Drive).
- [ ] Given that grant, when he opens `Social Content`, then he sees everything inside it, at any depth; breadcrumbs start at `Social Content` (names of parent folders are never shown).
- [ ] Given a guessed id of any file outside his folders, when he opens it, then he gets 403 (same as any other Drive he has no access to).
- [ ] Search, Gallery, Home "recent files" and Favorites only ever show files inside his folders.
- [ ] *Can edit* on a folder lets the grantee upload, create folders, rename, move and delete **inside** it, and create share/raw links for its files; moving something out to a place he cannot edit is refused. Edit rights come only from ownership and grants, never from the role.
- [ ] Whole-Drive grants keep working; a user may have both kinds. Effective right on a file = the strongest grant that covers it.
- [ ] Only the owner, or an admin for members of their own teams, can add or remove grants (Team → Access). Every change is written to the audit log. If a granted folder is deleted, its grants disappear; if it is trashed, the grant gives nothing until it is restored.
- [ ] Drive storage (used/total) is shown only to people with whole-Drive access.
- [ ] Empty state for a person with no grants: "You don't have access to any folders yet. Ask the owner to share one with you."
Priority: Must

**F25. Bulk share links for spreadsheets.** As a user with edit rights, I select many files (Ctrl/Shift-click or Ctrl+A), choose **Share ▾ → Copy links for N files** and a kind (*Edit*, *View only*, *Raw file*, *Image*), and get every link at once, so I can paste them into a sheet for Amazon and other listings.
- [ ] One request creates (or reuses) a link for every selected file the user may share; folders are skipped for raw/image, non-images are skipped for image links; the toast says how many were copied and how many skipped and why.
- [ ] The clipboard holds one row per file: `file name<TAB>link`, so pasting into Google Sheets or Excel fills two columns (name, link).
- [ ] Up to 500 files per action; the server re-checks edit rights on every file (Drive or folder grant).
- [ ] Existing links are reused (no duplicates, password/expiry untouched).
Priority: Must

**F26. Appearance settings (platform theme).** As the owner, I set the brand colours (light and dark), font and corner style for everyone in **Settings → Appearance**, with a live preview and **Reset to default**; as any user, I choose **Light / Dark / System** for myself.
- [ ] Values are validated on the server (hex colours, fonts from a fixed list, radius 0–16 px) and stored in `settings`; they apply to every page on the next load without a redeploy, and every change is audited.
- [ ] Only the owner can save the platform theme (403 for others); each user's Light/Dark/System choice is stored in their browser and applied before first paint (no flash).
- [ ] Text keeps 4.5:1 contrast: a primary colour that fails contrast against the background is refused with a clear message.
Priority: Must

**F27. Speed.** The portal feels instant on a normal connection.
- [ ] Folder open p95 < 300 ms, page navigation < 1 s after the first visit, no API call repeated within its cache time (see performance.md caching table).
- [ ] Per request, the user's grants are loaded once (not once per check).
- [ ] The local demo runs a production build (development mode compiles each page on first visit and is not representative).
- [ ] Opening feels instant: folders are loaded ahead (link/folder hover, the open folder's first 8 sub-folders when idle); files ≤ 15 MB that the viewer can show load after a 150 ms hover or on selection; the viewer opens at once on Google's large thumbnail; next/previous files load while one is open; reopening a file within 10 min needs no download.
- [ ] Folder lists, Drives and the dashboard are kept in the browser for 24 h (names and metadata only, never file bytes), shown at once on the next visit and refreshed quietly; wiped on sign-out, on the login page, and when another person signs in on that browser.
- [ ] PDFs render page by page from byte ranges (page 1 before the whole file has downloaded); "Open full viewer" keeps the browser viewer for search and print.
- [ ] Nothing loads in the background on data-saver or 2G; at most 2 background file loads at once.
Priority: Must

## 4. Out of scope (this version)

- Cloudflare Workers/R2, any second host. (Vercel + Supabase only.)
- Moving file bytes out of Google Drive (Supabase Storage is **not** used for files).
- Native desktop app, drive-letter mounting, local sync.
- OneDrive / Dropbox.
- AI features inside Open Drive (EG Automation is a separate system and an API client).
- Real-time co-editing inside the portal (Google editors are used).
- Open sign-up: every human user needs owner approval.
- Public SEO pages (the portal is private; links are `noindex`).

## 5. Roles and permissions

| Action | owner | admin | user | guest | API key |
|---|---|---|---|---|---|
| Approve users, set roles, Drive and folder access | ✓ all | ✓ members of their teams (no roles) | – | – | – |
| Create teams, set a team's admin | ✓ | – | – | – | – |
| Add or remove team members | ✓ | ✓ own teams | – | – | – |
| Change platform appearance (colours, font, corners) | ✓ | – | – | – | – |
| Be demoted, suspended or removed | never | by owner | by owner or their team's admin (suspend only) | – | – |
| Connect a Drive | ✓ | ✓ | ✓ | – | – |
| Relabel or disconnect a Drive | ✓ all | own and team members' Drives | own Drives | – | – |
| Create / revoke API keys | ✓ | – | – | – | – |
| Settings (link defaults, upload rules) | ✓ | – | – | – | – |
| Browse, search, preview, download (own, team or granted Drives **or granted folders**) | ✓ all | ✓ own, team members', granted | ✓ own and granted | – | `files:read`, own folders |
| Upload, new folder, rename, move, delete | ✓ | where they can edit | where they can edit (own Drives, grants with can-edit) | edit link only | `files:write`, own folders |
| Create share / image / raw links | ✓ | where they can edit | where they can edit | – | – |
| Create signed raw links | ✓ | ✓ | ✓ | – | `links:create`, own folders |
| Manage webhooks | ✓ | – | – | – | `webhooks:manage`, own folders |
| Open `/s/`, `/i/` and `/r/` links | ✓ | ✓ | ✓ | ✓ | anyone |

## 6. SEO goals

Not applicable: Open Drive is a private tool. Every page sends `noindex`; `/d/` and `/i/` responses send `X-Robots-Tag: noindex`; `robots.txt` disallows everything.

## 7. AI use

**No.** Open Drive does not send data to any AI model, so `ai-setup-guide.md` is not needed. EG Automation (a separate system that uses Claude) is only an API client. If AI is ever added to Open Drive, the guide is written first.

## 8. Performance expectations

- Users now: ~15 staff; in 12 months: ~40. API clients: 1 now, ~3 in 12 months.
- Data now: ~5 Drives, ~200k files; 12 months: ~15 Drives, ~1M files.
- Folder open p95 < 300 ms; search < 500 ms; video start ~2 s; signed link first byte < 1 s.
- Full budgets in `performance.md`.

## 9. Integrations

| System | Purpose | Direction |
|---|---|---|
| Google OAuth + Drive API v3 | Login; storage, metadata, changes, push notifications | Out (and Google push in) |
| Supabase (Postgres) | Index, users, links, keys, events | Out |
| Vercel Cron | Sync (5 min), webhook delivery (1 min), channel renewal, cleanup | In |
| EG Automation | Reads files, creates signed links, receives webhooks, uploads assets | In (API) and out (webhooks) |
| Meta / YouTube / LinkedIn fetchers | Download raw files from `/d/` links | In |

## 10. Data and compliance (DPDP Act 2023)

| Personal data | Why | Retention | Deletion |
|---|---|---|---|
| Team member name, email, Google avatar, Google subject id | Sign-in, approval, audit | While the account exists | Owner deletes the user; audit rows keep only the user id |
| IP address in audit log and API request log | Abuse investigation | Audit 12 months; API request log 30 days | Automatic purge (cron) |
| Connected Drive account email | Show which Drive is which | While connected | Removed on disconnect |
| File contents | Stay in Google Drive; Open Drive never copies bytes to its own storage | Google's retention | Delete in Drive or Open Drive |

No personal data is sent to third parties except Google (storage) and the webhook targets the owner registers (file metadata only). Logs never contain tokens, API keys or full file contents.

## 11. Constraints

- Hosting: Vercel Pro (Next.js) + Supabase (Postgres, Mumbai region `ap-south-1`) . Vercel functions run in `bom1` (Mumbai), next to the database. No Cloudflare, no Redis.
- Delivery: implemented continuously in phases P1–P5 (see `task.md`); EG Automation Must items (F14–F16, F22) and F23 come first, hard limit Fri 2026-11-27.
- Team: 1 full-stack developer with Claude Code.
- Devices: desktop Chrome/Edge first (installable PWA), responsive down to 375 px.
- Language: English; dates `9 Nov 2026`, sizes in KB/MB/GB (1024-based, like Windows).

## 12. Open questions

None blocking. Decisions taken on 2026-11-09 and recorded in `memory.md`:
1. Download links use the main app domain (`NEXT_PUBLIC_APP_URL`); a separate subdomain can be added later without API change.
2. Only the owner creates API keys; keys default to 90-day expiry.
3. Signed link maximum stays 24 h, as the change request asks.
4. Vercel bandwidth alert at 500 GB/month; owner reviews before raising.
