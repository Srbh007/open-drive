# Memory · Open Drive

Newest entries on top. Add a line the same day you learn something.

## Decisions

- 2026-11-30 · OD-137 D1 · Two upload modes: a custom folder spreads each file over any Drive (merged view), a project keeps all its files on one Drive and downloads as a ZIP · by: owner
- 2026-11-30 · OD-137 D2 · Round robin per person (pointer in Postgres `rr:<userId>`, 30 days); no safety margin, a file fits when free space ≥ its size · by: owner
- 2026-11-30 · OD-137 D3 · Everyone with whole-Drive write may use automatic uploads (not owner-only); each Drive has a per-Drive "take automatic uploads" switch (`in_pool`) · by: owner
- 2026-11-30 · OD-137 D4 · Custom folders never adopt an existing folder: each Drive part is a new folder, so a person's own same-name folder is never pulled in · why: nothing existing changes meaning · by: owner

- 2026-11-24 · OD-136 D1 · Not doing: per-IP sign-up limit, per-link password-guess cap, "/d download link needs edit rights", "API responses no-store" · why: personal app, small group · by: owner
- 2026-11-24 · OD-136 D2 · No email verification; Google sign-in is the trusted way in, email + password is a small convenience login; people set or change their own password in Settings · by: owner
- 2026-11-24 · OD-136 D3 · Files stay in Google Drive; the app is an installable web app and cannot appear in Windows File Explorer like OneDrive (Windows allows that only for native sync apps); parked: Google Drive for desktop or a WebDAV endpoint later · by: owner
- 2026-11-24 · OD-136 D4 · Forgotten password: the owner, or the admin of a team the person is in, sets a temporary password from the Team screen; or the person signs in with Google (last 15 minutes) and sets a new one in Settings without the old one; both end the person's other sessions · by: owner

- 2026-11-16 · Only owner address: sharmasaurabh2604@gmail.com (the second address was removed from OWNER_EMAILS). An account already promoted stays owner until changed in the database — the API never demotes the owner · by: owner
- 2026-11-16 · Speed: per-user access data cached 10 s per instance (`userAccessMemo`, cleared by `forgetUser`); rename/move/new-folder/trash write change events and audit rows after the response (`defer.ts`); listings load scope, Drive and folder in parallel and skip the parent lookup; /me, drives and dashboard queries run in parallel; daily cleanup cron also keeps the Supabase free project awake · by: owner

- 2026-11-15 · Upstash Redis removed (OD-130): TTL store = process memory over Postgres UNLOGGED tables `cache_entries` (Google access tokens, encrypted, single-flight refresh) and `rate_limits` (fixed window, one atomic upsert; over-limit keys refused from memory). A delete only reaches other instances' memory when their entry expires · why: owner request; one less service and network hop · by: owner
- 2026-11-15 · Vercel functions pinned to `bom1` (Mumbai) next to Supabase `ap-south-1` · why: default `iad1` added ~200 ms per DB round trip, ~5 trips per request · by: owner review
- 2026-11-15 · v3.0 target model: roles user/admin/owner only, teams led by one admin, every user connects own Drives, email+password and Google on one account, owner addresses in `OWNER_EMAILS` get owner on first sign-in — server-only (plan in task.md) · by: owner

- 2026-11-10 · Instant open = preload on intent (hover 150 ms, selection, idle look-ahead, viewer neighbours) + short private browser caching + PDF.js range loading; no service-worker file cache yet (optional later) · by: CEO/CTO
- 2026-11-10 · Owner identity is enforced only server-side (`isOwnerEmail` in auth.ts); pages never reference OWNER_EMAIL; owner cannot be demoted/suspended/removed; no 2FA · by: CEO
- 2026-11-10 · Bulk share copies `name<TAB>link` rows (paste into sheets = two columns); a links-only variant was dropped as redundant · by: CTO
- 2026-11-10 · Platform theme is data (settings `appearance`): fixed font allow-list, hex-validated colours, WCAG contrast check; root layout is dynamic so changes apply without redeploy · by: CTO
- 2026-11-10 · Local demo = embedded Postgres 17 (18 beta crashes initdb on Windows) + production build; demo sign-in triple-guarded (DEMO_LOGIN, localhost URL, not Vercel) · by: CTO
- 2026-11-09 · Per-folder access for people (F24): grants on folders cover everything below them; effective right = strongest of Drive grant and covering folder grants, capped by role; folder-only users see their granted folders as the Drive root, breadcrumbs start at the grant, Drive storage hidden · why: owner shares single folders with freelancers/departments · by: CEO
- 2026-11-09 · OWNER_EMAIL is promoted to owner on every Google sign-in (not only the first) · why: an early sign-in before OWNER_EMAIL was set locked the owner into "pending" · by: CTO
- 2026-11-09 · Explorer URLs are `/drive/<driveId>/<folderId>` (+ `?q=`); the address-bar path is built by walking `parentId` through `GET /files/:id`, seeded from folder listings so it usually costs no extra call · why: no ancestors endpoint yet · by: UI owner
- 2026-11-09 · Context menus use Base UI (same Menu engine as dropdowns) instead of Radix, and viewers are `next/dynamic` · why: keeps `/drive` first-load JS under the 250 kB budget · by: UI owner
- 2026-11-09 · Copy → Paste and cross-Drive paste show "isn't supported yet" (no backend copy); only Cut → Paste inside one Drive moves · by: UI owner
- 2026-11-09 · Public raw links `/r/<slug>/<name.ext>` (link kind `raw`) for any file, permanent until revoked, Google-native files exported to Office formats · why: owner wants direct URLs ending in the real extension for other tools · by: CEO
- 2026-11-09 · OpenAPI contract kept as `docs/openapi.json` (not YAML) so the app serves it without a YAML parser; a test fails if a documented route file is missing · by: CTO
- 2026-11-09 · Delivery plan is phases → sub-phases with a Plan/Build/Test/Review gate each (no calendar weeks) · by: CEO
- 2026-11-09 · Database moves from Neon to **Supabase Postgres** (transaction pooler, postgres-js `prepare: false`); Supabase is used as a database only — no Supabase Auth or Storage · why: company standard, owner request · by: CEO
- 2026-11-09 · Auth.js stays for Google login · why: works today; Supabase Auth would duplicate Google OAuth and the approval flow · by: CTO
- 2026-11-09 · One API under `/api/v1` with two actor kinds (session user, API key) instead of a separate "public API" · why: one permission path, one contract · by: CTO
- 2026-11-09 · Old `/api/*` paths removed without aliases · why: UI and API deploy together; only `/s` and `/i` are public URLs and they don't change · by: CTO
- 2026-11-09 · Signed raw links served by our own `/d/<token>/<filename>` route streaming from Google · why: Google share links return HTML, Meta needs raw bytes; no second host allowed · by: CTO
- 2026-11-09 · Relay upload API (chunks through Vercel) for API keys; browser uploads keep going direct to Google · why: keeps Google session URLs and ids secret; API uploads are small generated assets · by: CTO
- 2026-11-09 · Explorer redesign scheduled after the EG Must items · why: EG deadline 11-27; current UI keeps working · by: CTO
- 2026-11-09 · Only owner/admin create API keys; default key expiry 90 days; signed links max 24 h; `/d` on the main domain; Vercel bandwidth alert 500 GB/month · by: CEO (defaults, revisit after launch)
- 2026-11-09 · Docs moved to the SOP file set; old PRD/ARCHITECTURE/DESIGN/RULES/IMPLEMENTATION_PLAN/PROMPTS removed (in git history) · by: CTO

## Known issues and gotchas

- 2026-12-01 · **Dates in server-rendered lists:** `formatDate` uses the runtime's time zone, so on pages prefetched on the server (Home, custom folders) print dates only after hydration (`LocalDate` in ItemCell.tsx, `useSyncExternalStore` flag). Printing them in the first HTML mismatches the viewer's zone (React #418).
- 2026-11-30 · /custom/<id> CLS 0.164: `use-place` called `useQuery({ enabled:false })` for the folder detail, creating an empty cache entry before the page's HydrationBoundary; TanStack only hydrates NEW queries during render (existing ones in an effect), so the header appeared after hydration · fix: read with `qc.getQueryData` via `useSyncExternalStore`, subscribed through `notifyManager.batchCalls` · checked: Lighthouse CLS 0
- Gotcha · never create a placeholder query (enabled:false) for data a page prefetches into a HydrationBoundary below it

- 2026-11-30 · A function that runs inside `db.transaction` but calls code using the global `db` takes a second connection; with the 5-connection pool several such uploads deadlock · fix: keep only `tx` inside the transaction (placement reservation and release do) (OD-137)
- 2026-11-30 · Disk full on C: stopped the parallel builders and the production build/Lighthouse run · fix: free disk space before the build team starts; build + Lighthouse for OD-137 still pending (OD-137)
- 2026-11-30 · `openapi.test.ts` maps every `{param}` except token/filename/userId to `[id]`, so `DELETE /api/v1/uploads/plan/{placementId}` (folder `[placementId]`) is not in openapi.json; documented in architecture.md · fix when the test is changed (OD-137)

- 2026-11-24 · Signed-in pages painted 2.4–3 s late (LCP render delay): a `<Suspense fallback>` around the shell in the force-dynamic portal layout made React stream the skeleton first and reveal the real page through its throttled `$RC` script · fix: no Suspense boundary around the shell; /team server-prefetches teams + users; settings reads the prefetched me/drives · checked: curl HTML holds the real content; mobile LCP 0.5–1.1 s, CLS 0 (OD-136 Phase F)
- Gotcha · `dynamic(..., { ssr: false })` is not allowed in a server component (Next 15): keep it in a small client wrapper file (e.g. `team/team-table-slot.tsx`)

- 2026-11-24 · OD-136 audit results: static checks green (run with 4 test workers); CTO audit and network audit both REQUEST CHANGES, fixed, then APPROVED; Lighthouse before: performance 89–99, accessibility 94–100, LCP 2.8–3.3 s on /drive, /team, /settings. Lighthouse after: see task.md. Plan: `docs/plan-od136-audit-fixes.md`
- Gotcha · Node `BlockList` with an IPv6 `::ffff:0:0/96` subnet also matches every IPv4 address, so that rule blocked all IPv4; unwrap hex-form IPv4-mapped addresses and fail closed instead (`ssrf.ts`)
- Gotcha · The WHATWG URL parser throws on IPv6 zone ids (`fe80::1%eth0`); treat the throw as "blocked", never as "allowed"
- Gotcha · `docx-preview` builds `<style>` elements from unescaped document strings, so a crafted .docx could restyle the app; `sanitizeRenderedDom` removes `<style>` blocks
- Gotcha · vitest needs `maxWorkers: 4` (each PGlite worker holds its own in-memory Postgres; unlimited workers ran out of memory)

- 2026-11-10 · Restoring the saved query cache in `Providers` caused React hydration error #418: the shell hydrates later inside its Suspense boundary and rendered restored data the server never sent · fix: restore in `ExplorerShell` (inside the boundary) with useLayoutEffect · found in the browser on the production build
- Gotcha · Viewer file URLs carry `v` (Drive version) and `u` (user id) so the browser may cache them; never make the plain content URL cacheable (another person on the same browser would get the cached bytes without an access check)
- 2026-11-10 · Security audit: `pnpm demo` listened on all network interfaces and demo sign-in accepted any stored email (incl. "owner") → anyone on the LAN could become owner while the demo ran · fix: demo binds 127.0.0.1; demo sign-in only accepts seeded accounts (google_sub `demo-*`)
- 2026-11-10 · `pnpm dev` showed a blank app: CSP blocked React Refresh's eval · fix: `'unsafe-eval'` in development only (next.config.ts)
- 2026-11-10 · Google Docs/Sheets showed "0 B" · fix: no size for Google-native files (ItemCell)
- Gotcha · embedded-postgres initdb on Windows fails (0xC0000005) with the Postgres 18 beta and in paths containing spaces → pinned 17.11, data dir `~/.opendrive-demo-db`
- 2026-11-09 · Frontend review (16 findings) fixed: stored XSS in .docx preview (altChunks off + `sanitizeRenderedDom`), Drive-access grid could save to the wrong user (per-user query + tagged draft), infinite next-page retry loop, Copy link ignored `copy_link_default`, stale caches after mutations/uploads/disconnect, global Ctrl+C hijack, a11y (Enter on Home/Gallery/Favorites, tree arrows, viewer labels), /team ungated, viewer jumped files on refresh, login lost `from` (now safe same-site redirect), uploads offered read-only Drives, SW dead caching branches (now offline page only), N+1 webhook folder names, missing favorite/caption/tag UI (now in Details pane), huge files froze viewers (size caps) · tests: `sanitize-dom.test.ts` + existing suites
- Pattern · Any user access check goes through `userScope()` + `rightOnRow()`/`loadFileForActor()`; list queries use `visibleFilesSql(scope)` — never filter by Drive ids alone
- Open · CSP still allows `'unsafe-inline'` scripts (Next hydration); move to nonces · `/team` first-load JS 209 kB (budget 200 kB) · Revoke from a file's menu (F23) and cross-Drive copy (F12 Should) not built yet
- 2026-11-09 · Whole UI rendered in Times New Roman: `--font-sans` used `var(--font-inter)` without a fallback, and `--font-inter` is only defined on <body>, so at :root the stack was invalid · fix: `var(--font-inter, Inter)` in tokens.css · found by opening the app in a browser
- Gotcha · PGlite's socket server cannot back `next dev` (statements from multiple connections interleave → "prepared statement does not exist"); use a Supabase dev project for local runs
- Gotcha · `GET /drives` has no per-Drive `canEdit`, so editors without edit rights on a Drive still see edit commands enabled; the API answers 403 and the UI shows that message. Viewers (role) see them disabled.
- Gotcha · Design tokens use Tailwind's own `--color-*` names (`--color-muted` is the muted TEXT colour); globals.css maps them with `@theme inline` so `bg-muted` = surface-2 and `text-muted-foreground` = `--color-muted`. Never add a non-inline `@theme` colour that reuses a token name.
- 2026-11-09 · Server review (15 findings) fixed: trash 500 + links not revoked (`= any(array)` → `inArray`), stored XSS via raw links (active types forced to download + CSP sandbox), viewers could make public links (now editor + can-edit), concurrent syncs (row lease on `sync_state.locked_until`), webhook lease overrun (60 s worker budget + 10 s hard deadline), webhooks outliving their key (creator re-checked at delivery), double restore events, moves/trash lost from changes feed (event scope snapshot `scope_ids`/`prev_scope_ids`), gzip length mismatch (`Accept-Encoding: identity`), malleable tokens (strict regex), scan missing concurrent changes (cursor taken first), guest upload indexing before check, SSRF ranges, /r CDN cache (now no-store) · tests: `src/server/services/review-fixes.test.ts`
- Gotcha · Migration baseline is FROZEN from commit "fix(review)…": no database had applied it before; every later schema change is a new forward migration (`pnpm db:generate`)
- 2026-11-09 · `PATCH /settings` had no admin check (any approved user could change link/upload settings) · fix: `role: 'admin'` on the route · test: review
- 2026-11-09 · Clicking Copy link again wiped a link's password/expiry · fix: reuse the existing link unchanged · test: `eg-api.test.ts` "keeps a password"
- 2026-11-09 · `copy_link_expiry_days` was saved but never applied · fix: `expiryFor()` in share-links service
- 2026-11-09 · Owner detection compared emails case-sensitively and ignored `email_verified` · fix: auth.ts
- 2026-11-09 · `src/app/page.tsx` and `(portal)/page.tsx` both claimed `/` · fix: removed the scaffold page
- 2026-11-09 · Neon HTTP driver cannot run transactions, so `PUT drive-access` (which uses one) would have failed · fix: postgres-js on Supabase
- Gotcha · The initial scan of a newly connected Drive is silent (no file events), otherwise every existing file would fire `file.created` webhooks
- Gotcha · Tests need Node ≥ 22.15 (jsdom → undici uses newer zlib APIs); CI uses latest Node 22
- 2026-11-09 · Responses used `{ ok, data }` and routes were unversioned · fix: OD-103/104 · test: contract tests
- 2026-11-09 · 11 routes bypassed the shared error wrapper · fix: OD-103 (`defineRoute`/`defineByteRoute` everywhere)
- 2026-11-09 · Drizzle journal jumped 0000 → 0002 · fix: OD-102 regenerated a clean baseline for Supabase (new database, so no applied history to protect)
- 2026-11-09 · `/api/folders` default limit 1000 · fix: OD-104 items route max 100 + infinite query
- 2026-11-09 · Middleware treated any path ending in an image extension as public and redirected API calls to /login · fix: OD-104 explicit allow list; `/api/*` returns 401 JSON
- 2026-11-09 · `src/app/dev/explorer` demo shipped to production · fix: OD-101 removed
- 2026-11-09 · Sync ignored video width/height and checksums · fix: OD-107
- Gotcha · Changing the Drive-connect callback path means updating **Authorized redirect URIs** in Google Cloud Console to `/api/v1/drives/connect/callback`
- Gotcha · Google-native files (Docs/Sheets/Slides) have no size or checksum and can't be served raw; signed links refuse them with 422
- Gotcha · Vercel Firewall challenge must bypass `/d/` or Instagram publishing fails with a download error

## Patterns to follow

- Any route: `export const GET = defineRoute({ auth, scope, query, handler })` — never hand-write error JSON.
- Any list route: `parsePage(query)` → service returns `{ rows, total }` → `paged(rows, page)`.
- Any access to a file/folder by id: `loadFileForActor(actor, id, need)` from `access.ts`.
- Any client call: `api.get/post/patch/del` from `src/lib/api-client.ts` inside a TanStack Query hook.

## Change log

- v2.0.0 · 2026-11-09 · SOP docs; Supabase; `/api/v1` + standard envelope; API keys; signed raw links; events/webhooks; upload API; Windows 11 Explorer UI (OD-101..122)
- v1.0.0 · 2026-10-31 · Phases 0–6
