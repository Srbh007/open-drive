# Tasks · Open Drive

Newest plan on top. Finished tasks move to the Archive. Each task is 1–2 days and follows the SOP template.

## OD-136 · Audit fixes (security, speed, accessibility, docs) · status 2026-11-24

Plan and phases: `docs/plan-od136-audit-fixes.md`. Phases A, B, C, E built, tested (351 tests green) and reviewed APPROVE; Phase D (docs and rule fixes) is this docs pass. Lighthouse after: not yet run on a signed-in build; record the result here.

## v3.0 plan · Roles, teams, own Drives, password login, speed · approved by owner 2026-11-15

### Why
Owner review (2026-11-15): the product must have exactly three roles — **user**, **admin**, **owner** — with
sign-in by **email + password and by Google** (both on one account); every **user connects their own Drives**;
an **admin manages a team** and sees only the Drives of that team; the **owner sees everything**. The app is also
slow, and Upstash Redis must go (TTL store in memory + Postgres instead).

Root causes found in review: four roles and no team model (`isManager()` gives every admin all Drives);
Drive connect is admin-only; Google-only sign-in; favorites shared by everyone; ~5 DB round trips per request
with Vercel in `iad1` (default) and Supabase in Mumbai `ap-south-1`; an Upstash REST hop on every Google call and
every public hit; thumbnails cost a full auth chain + 2 Google calls each; per-row N+1 queries.

### Phases → sub-phases (each sub-phase: Plan → Build → Test → Review; gate = typecheck, lint, test, build green)

| Phase | Sub-phase | ID | Scope | Depends on | Done when |
|---|---|---|---|---|---|
| **P1 TTL store (no Redis)** | 1.1 Schema | OD-130 | `cache_entries`, `rate_limits` (UNLOGGED, RLS on), migration 0003 | – | Migration applies on PGlite |
| | 1.2 TTL cache | OD-130 | `src/server/ttl-cache.ts`: memory layer (bounded, TTL) over Postgres layer, single-flight loads | 1.1 | Unit + PGlite tests |
| | 1.3 Rate limiter | OD-130 | `ratelimit.ts` on Postgres fixed window (atomic upsert) + memory deny cache; same `limit()` interface | 1.1 | Window/reset tests; call sites unchanged |
| | 1.4 Token cache | OD-130 | `google/tokens.ts` on ttl-cache (encrypted value), single-flight refresh, delete on disconnect/invalid_grant; purge in daily cron | 1.2 | tokens tests |
| | 1.5 Remove Upstash | OD-130 | deps, env, `.env.example`, demo, playwright, docs; `vercel.json` region `bom1` (next to Supabase) | 1.3, 1.4 | No `upstash` string left; build green |
| **P2 Roles + teams** | 2.1 Roles | OD-131 | enum → `user`/`admin`/`owner` (viewer/editor → user); edit right comes only from grants | P1 | Migration maps old rows; access tests |
| | 2.2 Teams model | OD-131 | `teams` (one admin each), `team_members`; owner creates teams and appoints admins | 2.1 | Schema + service tests |
| | 2.3 Access rules | OD-131 | `access.ts`: owner = all; admin = own Drives + Drives of team members + grants; user = own Drives + grants | 2.2 | IDOR tests per role |
| | 2.4 Team admin API | OD-131 | admin lists/approves/grants only own team members, only on Drives the admin can reach; owner everything | 2.3 | Route tests 403/200 |
| | 2.5 Team UI | OD-131 | Team screen: owner sees teams, admin sees own team | 2.4 | Browser check |
| **P3 Own Drives** | 3.1 Ownership | OD-132 | `drive_accounts.owner_user_id`; connect open to every approved user; only owner of Drive / its team admin / owner may relabel, share, disconnect | P2 | Route tests |
| | 3.2 Takeover fix | OD-132 | reconnect upsert only updates when the same person owns the Drive | 3.1 | Test: other user reconnect → 409 |
| **P4 Password login** | 4.0 Owner bootstrap | OD-133 | ~~password bootstrap~~ → Google-first (review BLOCKER). `OWNER_EMAILS` env (comma list, replaces `OWNER_EMAIL`; owner gave 2 addresses 2026-11-15, reduced to one 2026-11-16). Server-only `registerOrSignIn()` in `services/auth-credentials.ts`: first password sign-in with an owner address and no stored password creates the account as owner + approved, stores the scrypt hash, signs in at once; later sign-ins must match that password; Google sign-in with a verified owner address also = owner. Never in UI code. Risk: whoever registers first claims it → owner registers right after deploy; audit `owner.bootstrap` | 4.1 | Tests: first sign-in creates owner; wrong password later → refused; non-owner email → pending |
| | 4.1 Credentials | OD-133 | `user_credentials` (scrypt hash), Credentials provider next to Google, same `users` row by verified email | P2 | Auth tests |
| | 4.2 Sign-up + approval | OD-133 | register form → pending (same approval flow); login rate limit (P1 limiter); lockout | 4.1 | Tests |
| | 4.3 Set/change password | OD-133 | signed-in user sets or changes password; Google users can add one | 4.1 | Tests |
| **P5 Personal favorites** | 5.1 | OD-134 | `user_favorites (user_id, file_id)`; captions/tags stay shared; migrate stars to their last editor | P2 | Tests |
| **P6 Speed** | 6.1 Request path | OD-135 | user row + scope in one query, memory TTL 30 s keyed by user, cleared on grant/role change | P2 | ≤ 2 DB trips per request |
| | 6.2 Thumbnails | OD-135 | skip scope re-load via memo, browser cache `immutable` by version, no Google meta call when cached | 6.1 | Grid of 100 → p95 budget |
| | 6.3 Queries | OD-135 | count only on page 1, trigram on caption, fix N+1 (`grantedRoots`, `getFolderAccess`, bulk ops) | – | performance.md budgets |

Open questions (asked before the phase starts): can a user be in more than one team (P2)? Does an admin get
edit rights on team Drives or read-only (P2)? Is password reset by email needed, and with which mail provider (P4)?

Spec per phase: `docs/spec-<name>.md` (P1: `docs/spec-ttl-store.md`).

**Status 2026-11-15:** P1 ✅ built (1.1–1.5) — typecheck, lint, rules, 211 tests, build green; review: no blockers,
3 minor fixed (delete errors swallowed+logged, no query params in logs, expiry test isolated). Known, accepted:
a disconnect racing an in-flight token refresh can re-cache a dead token until its TTL; other instances keep a
deleted token in memory until expiry. Not verified on real Supabase/Vercel yet (migration 0003 must be applied:
`pnpm db:migrate`). Next: P2 after the open questions are answered.

**Status 2026-11-15 (later):** P2–P6 built in one pass (`docs/spec-v3-access.md`, migrations 0004 + 0005).
Owner answers: users may be in several teams; admins view + edit team Drives; owner addresses are claimed via
Google only (password owner bootstrap dropped after review BLOCKER), then a password can be added in Settings.
Opus review round 1: 1 BLOCKER + 2 MAJOR → fixed (Google-first owner; session_version ends old sessions on password
change / Google link; admins add only pending unteamed sign-ups). Password reset by email: not built (open question).
Not verified on real Supabase/Google/Vercel or in a browser.

## Status · 2026-11-09 (branch `feat/sop-redesign-eg-api`)

| Phase | Status | Evidence |
|---|---|---|
| P0 Docs | ✅ Done | SOP doc set, CLAUDE.md, AGENTS.md |
| P1 Foundation (1.1–1.5) | ✅ Done | Supabase migrations apply to empty Postgres (PGlite); every route on `defineRoute`; CI + `check-rules` |
| P2 EG Must + raw links (2.1–2.6) | ✅ Done | Acceptance tests 1–3 as route tests; `/r` tests; OpenAPI contract test |
| P3 Should (3.1–3.4) | ✅ Done | Events/changes, webhooks (signing, retry, SSRF), upload API, push channels — tests |
| Server review | ✅ 15 findings fixed | `review-fixes.test.ts` |
| P4 Explorer UI (4.1–4.5) | ✅ Done | 158 unit tests; `/drive` first load 238 kB; API gaps closed (`gaps.test.ts`) |
| P5.1–5.3 Hardening + setup | ✅ Done | CSP/headers, robots, Lighthouse + k6 configs, 7 production smoke tests, `setup-env.mjs`, README |
| Final UI review | ✅ 16 findings fixed | `sanitize-dom.test.ts` + suites |
| OD-124 Per-folder access (F24) | ✅ Done | `folder-access.test.ts` (8 acceptance tests), `FolderAccessEditor.test.tsx`; migration `0002_folder_access` |
| P5.4 Live joint tests | ⛔ Needs owner accounts | Supabase project, Google OAuth client, Vercel deploy → `scripts/acceptance.sh`, k6, Instagram reel test |

Not verified anywhere yet: real Google/Supabase/Vercel behaviour, visual check of the UI in a browser (light/dark, 375–1920 px), 1 GB download through Vercel.

## Delivery plan (v2.0): phases → sub-phases

Work starts immediately and runs continuously; no calendar weeks. Every sub-phase runs the loop
**Plan → Build → Test → Review** and passes its gate before the next sub-phase that depends on it starts.
Independent tracks run in parallel (P4 UI runs beside P2/P3 once P1 is merged).

**Gate for every sub-phase:** `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` green · new logic has tests · review against `rules.md` (no logic in frontend, no raw colours, zod on every input, access check on every route, pagination, files < 400 lines) with zero open findings · docs updated.

| Phase | Sub-phase | ID | Scope | Depends on | Gate (done when) | Track |
|---|---|---|---|---|---|---|
| **P0 Docs** | 0.1 SOP doc set | OD-101 | prd, architecture, rules, design, performance, task, memory, CLAUDE.md, AGENTS.md | – | CEO can read the plan ✅ | A |
| **P1 Foundation** | 1.1 Supabase + schema | OD-102 | postgres-js on pooler, new tables/columns, clean migrations, RLS, env vars | 0.1 | Migrations apply to empty Postgres (PGlite test) | A |
| | 1.2 API core | OD-103 | `defineRoute`/`defineByteRoute`, envelope, error codes, pagination, actor (session/key), `access.ts`, `folder-scope.ts` | 1.1 | Unit + PGlite tests for envelope, actor, IDOR | A |
| | 1.3 Route migration | OD-104 | every route → `/api/v1` on `defineRoute`, services in `src/server/services` | 1.2 | No route outside v1 except auth; route tests green | A |
| | 1.4 Client migration | OD-104 | `src/lib/api-client.ts`, every fetch uses it, middleware allow-list, SW cache bump | 1.3 | Build green; no `/api/` string outside api-client | A |
| | 1.5 Quality tooling | OD-101 | `scripts/check-rules.mjs`, CI (Node 22 latest, rules check, PGlite tests) | 1.3 | CI config runs all gates | A |
| **P2 EG Must + raw links** | 2.1 Indexer metadata | OD-107 | checksums, createdTime, description, video dims, postId, events hook | 1.3 | Parse tests incl. postId | A |
| | 2.2 API keys | OD-106 | service, routes, per-key rate limit, request log | 1.2 | Create/verify/revoke/rotate tests; 401/403/429 | A |
| | 2.3 Read API | OD-108 | `File` DTO, folders/:id, folders/:id/files (modifiedSince, type, recursive), files/:id | 2.1, 2.2 | Acceptance test 1 (PGlite) | A |
| | 2.4 Signed `/d` links | OD-109 | token sign/verify, `POST files/:id/links`, `/d/:token/:filename` GET+HEAD, Range | 2.3 | Acceptance tests 2, 3 (mocked Google) | A |
| | 2.5 Public raw `/r` links | OD-123 | `raw` link kind, `/r/:slug/:filename`, Google-native export, revoke | 1.3 | 200/206/410/404 tests | A |
| | 2.6 OpenAPI | OD-110 | `docs/openapi.json` + `/api/v1/openapi.json` | 2.3–2.5 | Spec lists every §5.1 route | A |
| **P3 Should** | 3.1 Events + changes | OD-112 | file_events from indexer and portal mutations, `folders/:id/changes` | 2.1 | Ordered feed, 410 on old cursor | A |
| | 3.2 Webhooks | OD-113 | CRUD, fan-out, delivery worker (`after()` + cron), HMAC, backoff, SSRF guard | 3.1 | SSRF + signature + retry tests | A |
| | 3.3 Upload API | OD-114 | multipart ≤ 4 MB, relay sessions, chunk PUT, complete | 2.2 | Chunk maths + flow tests | A |
| | 3.4 Push + social | OD-115 | Drive `changes.watch`, `/google/push`, renew + cleanup crons, social-setup | 3.1 | Channel token tests; vercel.json crons | A |
| **P4 Explorer UI** | 4.1 Tokens + shell | OD-116 | `src/styles/tokens.css` (every variable), AddressBar, CommandBar, NavPane (This PC), StatusBar | 1.4 | Matches design.md §3 light/dark | B |
| | 4.2 Views | OD-117 | Tiles (default), XL/L/M icons, List, Details, Gallery; own file-type icons; infinite paging | 4.1 | 5,000 items smooth | B |
| | 4.3 Clipboard + keyboard | OD-118 | cut/copy/paste (batch move), rename, new folder, delete + undo, shortcuts | 4.2, 1.3 | F12 acceptance | B |
| | 4.4 Panes + mobile | OD-119 | details pane, context menus, drawer/bottom sheet | 4.2 | 375/768/1024 checks | B |
| | 4.5 Settings screens | OD-120 | API keys, webhooks, raw links (Share ▾ → Copy raw link), Links page kinds | 2.2, 2.5, 3.2 | Screens wired to v1 | B→A |
| **P5 Hardening + setup** | 5.1 Security review | OD-121 | IDOR, SSRF, key leakage, headers (CSP, HSTS), rate limits | P2–P4 | Zero high findings | A |
| | 5.2 Performance | OD-121 | Lighthouse CI config, k6 script, bundle check | P4 | Budgets in performance.md | A |
| | 5.3 Setup + runbook | OD-111 | README setup (Supabase, Google, Vercel, Upstash), `vercel.json`, seed/owner bootstrap, acceptance curl script | P2 | A new dev can deploy from README | A |
| | 5.4 Joint tests | OD-122 | 1 GB `/d` download, Instagram reel via Graph API (needs live env) | 5.3 | Run with EG team on staging | live |

Tracks: **A** = backend + integration (main branch of work), **B** = Explorer UI (parallel worktree, merged after review).
Hard external limit: EG Automation Must items (2.2–2.6) live by Fri 2026-11-27.

---

## OD-125..127 · Bulk links, appearance, speed (prd F25–F27) · owner @dev · started 2026-11-10

### 1. Problem and objective
Owner feedback after the first demo: (a) needs one-click links for many files to paste into sheets for Amazon; (b) platform look must be editable (colours, font) by owner/admin, with dark/light; (c) the app felt slow; (d) owner identity must stay server-only.

### 2. Acceptance criteria
prd F25, F26, F27; architecture §6a.

### 3. Where the logic lives
Backend: `services/share-links.ts` (bulk), `services/appearance.ts` (validate, contrast check, CSS builder), `access.ts` (request memo). Frontend: CommandBar/ItemContextMenu bulk share, Settings → Appearance screen, theme toggle; root layout injects the theme CSS.

### 4. Routes and objects
`POST /api/v1/share-links/bulk`, `GET/PUT /api/v1/appearance`; settings key `appearance` (JSON).

### 6. Edge and failure cases
Mixed selection (folders, non-images, read-only files) · 500+ files · clipboard blocked · invalid colour/font/CSS injection attempt (`;}` in values) · low-contrast primary · theme missing/corrupt → defaults · user without admin opens Appearance · slow network.

### 8. Security, performance
Theme values are validated against strict patterns before being written into CSS (no injection). Grants loaded once per request (WeakMap per user row). Client cache times per resource; `/api/v1/appearance` cached 60 s.

### 10. Test plan
PGlite: bulk links (mixed selection, rights, reuse); appearance validation + contrast + CSS output; request memo (scope loaded once). UI: bulk share copies TSV; Appearance save. Gates: typecheck, lint, rules, tests, build, smoke; screens checked in the browser on a production build.

---

## OD-128 · Instant open: preloading folders and files (prd F27) · owner @dev · started 2026-11-10

### 1. Problem and objective
Owner: "whenever I click something it should feel like it opened instantly." Folder lists already prefetched on hover; files only started downloading on click, the PDF frame waited for the whole file, and every reopen downloaded again.

### 2. Acceptance criteria
prd F27 (instant-open items).

### 3. Where the logic lives
`src/lib/prefetch-file.ts` (limits, per-user versioned URL), `src/lib/query-persist.ts` (saved cache), `use-explorer-data.ts` (look-ahead), `ExplorerShell` (link-hover prefetch, restore inside the Suspense boundary), `ItemsView` (hover intent, selection), `ViewerModal`/`ImageViewer`/`VideoPlayer` (preview first, neighbours), `PdfViewer` (PDF.js, Range), `viewers/preload.ts` (viewer code when idle). Server: content route `v`/`u` → `private, max-age=600`; `toFileItems` parent lookup per Drive (index use).

### 4. Routes and objects
`GET /api/v1/files/:id/content?v=<version>&u=<userId>` (cacheable only when both match); localStorage key `od-query-cache-v1`.

### 6. Edge and failure cases
Shared browser (other user's cache) · edited file (new version → new URL) · access removed (cached copy ≤ 10 min in that browser) · data saver/2G · huge files · hover across many files · server HTML vs restored cache (hydration) · storage blocked/quota · PDF without ranges · offline.

### 8. Security, performance
Cache keys include the user id, and every uncached request is access-checked; nothing cached for API keys. Background loads capped (≤ 15 MB, 2 parallel, 150 ms intent). pdfjs-dist (~300 KB) only loads with the first PDF. CLS fixed: skeleton waits for hydration, saved view/sort load before paint, Home placeholders sized per Drive.

### 10. Test plan
`prefetch-file.test.ts` (limits, dedupe, parallel cap, data saver), `query-persist.test.ts` (restore, expiry, user switch, sign-out), `content-cache.test.ts` (cache headers by version/user, access still checked, per-Drive parents). Browser on the production build: look-ahead requests, zero API calls on revisit, PDF.js page render, no hydration errors, Lighthouse before/after.

---

## OD-124 · Per-folder access for people (prd F24) · owner @dev · started 2026-11-09

### 1. Problem and objective
Access is per whole Drive. The owner needs to share single folders with people (freelancers, departments) who must see nothing else. Objective: folder grants with the same guarantees as Drive grants: server-enforced, IDOR-safe, audited, owner/admin only.

### 2. Acceptance criteria
prd F24, all bullets.

### 3. Where the logic lives
Backend only: `src/server/access.ts` (one `userScope()` + `assertRowAccess()` used by every check), `services/items.ts` (scoped root listing, search, gallery, favorites, breadcrumbs), `services/drives.ts` (Drive list + dashboard), `services/users.ts` (grants). Frontend: Team → Access folder picker; Explorer reads `canEdit` from the server.

### 4. Routes and objects
Table `user_folder_access` (architecture §4). Route `GET/PUT /api/v1/admin/users/:id/folder-access`. `GET /api/v1/files/:id/path` returns `{ crumbs, canEdit }`. `GET /drives` returns `access: 'drive' | 'folders'` and hides quota for `folders`.

### 5. Files to change; code reused
Reuse `isWithinFolders`/`ancestorsOf`/`descendantFolderIdsSql` (already proven for API keys). Replace the drive-only checks in file-ops, uploads, share-links with row checks.

### 6. Edge and failure cases
Nested grants (outer wins in root listing) · grant + whole-Drive grant · viewer role with can_edit · granted folder trashed/deleted · move to Drive root or other Drive · upload to root by folder-only user · breadcrumbs above the grant · search hits outside grants · Drive disconnected.

### 7. Impact check + memory.md checked
Every `assertDriveAccess` call site reviewed (8). Migration baseline is frozen → new forward migration 0002.

### 8. Security, performance
Server-only enforcement; CTE depth guard; folder scope check is one CTE per request; search adds one OR'd descendant subquery per grant (owner-managed, small N).

### 10. Test plan
PGlite: folder-only user listing/search/gallery/path/IDOR/write rules; role cap; grants API audit; migration applies on top of baseline.

### 12. Better way?
Google-side sharing of the folder was considered and rejected: it would expose Google ids and bypass our audit and link rules.

---

## OD-101..105 · Foundation · owner @dev · due 2026-11-16

### 1. Problem and objective
The code works but does not follow company rules: `{ ok }` envelope, unversioned routes, 11 routes with hand-written errors, no actor model for service access, Neon instead of Supabase, docs outside the SOP. Objective: a foundation that every new route plugs into.

### 2. Acceptance criteria
- [ ] Every JSON route returns `{ success, data, error, meta }`; contract helper asserts it.
- [ ] Only `/api/auth/*` is outside `/api/v1`.
- [ ] Database runs on Supabase via postgres-js; migrations apply to an empty database.
- [ ] `resolveActor` returns user or key; folder-scope check proven by PGlite tests.

### 3. Where the logic lives
Backend: `src/server/api/*`, `src/server/access.ts`, `src/server/folder-scope.ts`. Frontend: `src/lib/api-client.ts` only.

### 4. Routes and objects
architecture.md §5.2 (path moves only, behaviour unchanged).

### 5. Files to create / change; code reused
Reuse `AppError`, `requireUser`, `requireDriveAccess` (moved into `access.ts`), `toFileItem`. Replace `src/server/errors.ts` with `src/server/api/*`. Move `src/app/api/**` → `src/app/api/v1/**`.

### 6. Edge and failure cases
Empty folder · 5,000 children · Google down (index still serves) · expired session on API (401 JSON, not a redirect) · PWA with old cache.

### 7. Impact check + memory.md checked
All client fetches change path and envelope → done in one PR with `api-client.ts`. Google OAuth redirect URI for Drive connect changes → owner updates Google Console (memory.md).

### 8. Security, performance
Middleware no longer redirects `/api/*` (routes return 401 JSON). Folder-scope CTE has depth guard 64. performance.md #10, #16, #18.

### 10. Test plan
Vitest: envelope, pagination, actor (mock auth), folder scope (PGlite), crypto. Existing tests updated to the new envelope. `pnpm typecheck lint test build`.

### 11. Daily deliverables
| Day | Deliverable | Done when |
|---|---|---|
| Mon | Docs + Supabase driver + migrations | PR draft opened |
| Tue | defineRoute + envelope + all routes moved | Typecheck green |
| Wed | api-client + UI migrated | Manual click-through |
| Thu | actor + access + folder scope | PGlite tests green |

### 12. Better way?
None found; Supabase Auth was considered and rejected (Auth.js already works and keeps Google login in one place).

## Archive

- Phases 0–6 of v1 (Oct 2026): scaffold, auth, Drive connect, index/sync, viewers, uploads/links, PWA/dashboard. Plans were in the removed `IMPLEMENTATION_PLAN.md` (see git history).
