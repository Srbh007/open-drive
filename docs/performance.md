# Performance · Open Drive · v2.0

Nov 9, 2026 · Owner: CTO

## Budgets

| Measure | Target | Checked by |
|---|---|---|
| LCP (portal, desktop / mobile) | < 1.8 s / < 2.5 s | Lighthouse CI |
| CLS | < 0.1 | Lighthouse CI |
| INP | < 200 ms | Lighthouse / field |
| Lighthouse performance | ≥ 80 | CI on every PR |
| API p95 — lists (items, files, search) | < 300 ms | api_request_log + Vercel logs |
| API p95 — heavy (dashboard, recursive list) | < 800 ms | same |
| `/d` time to first byte | < 1 s | k6 + acceptance test |
| Video start / seek | ~2 s / ~1 s | Manual + e2e |
| JS first load per page (compressed) | < 200 KB (explorer < 250 KB with virtualiser) | `next build` report |
| API calls on first load of a screen | ≤ 3 (me, drives, items) | Review |
| Webhook delivery after upload through Open Drive | < 60 s | Delivery log |

## The checklist

| # | Item | Applies? | How we do it | Checked by |
|---|---|---|---|---|
| 1 | Compress images | Applies | Thumbnails at s/m/l sizes from Google; never full images in grids | Lighthouse "properly size images" |
| 2 | Lazy loading | Applies | `loading="lazy"`, thumbnails only for visible virtual rows; viewers dynamically imported | Lighthouse "offscreen images" |
| 3 | Split code | Applies | Route splitting; `next/dynamic` for PdfViewer, DocxViewer, SheetViewer (SheetJS), CodeViewer (Shiki) | Build report |
| 4 | Cache API responses | Applies | TanStack Query cache times in architecture §8; `ETag` = Drive version on thumbnails | Network tab |
| 5 | CDN | Applies | Vercel CDN for static assets and `/i/*` (`s-maxage=86400`, `stale-while-revalidate=604800`) | `x-vercel-cache: HIT` |
| 6 | Minify | Applies | Production build | Lighthouse |
| 7 | Index the database | Applies | Indexes in architecture §4; browse uses (drive, parent, is_folder, name) | `EXPLAIN` in PGlite tests for items/files/changes queries |
| 8 | Reduce re-renders | Applies | Virtualised items; memoised item rows; selection in store keyed by id | React Profiler on explorer |
| 9 | Debounce input | Applies | Search 300 ms; tree filter 150 ms | Review |
| 10 | Paginate | Applies | page/limit ≤ 100 everywhere; explorer infinite query | Contract tests |
| 11 | Remove unused deps | Applies | `npx depcheck` monthly; Neon driver removed with the Supabase switch | Review |
| 12 | Defer non-critical scripts | Applies | No third-party scripts; SW registered after load | Lighthouse |
| 13 | Loading skeleton | Applies | Every view has a skeleton of the same layout | Review / CLS |
| 14 | Load balancer | N/A | Vercel and Supabase pooler handle this | – |
| 15 | Compress payloads | Applies | Vercel gzip/brotli on JSON; DTOs return only listed fields | Response headers |
| 16 | Connection pooling | Applies | Supabase transaction pooler (6543) + postgres-js `max: 5`, `prepare: false`; one client per function instance | Supabase connection graph flat under k6 |
| 17 | Cache computed results | Applies | Google access tokens (TTL store: memory → Postgres, TTL expires_in−300, single-flight); API keys are looked up by indexed prefix on every call (no cache, so revoke is instant) | Hit rate in logs |
| 18 | Fix N+1 | Applies | Items list joins annotations; folder-scope check is one CTE per request; path built in one CTE | Query count in tests |
| 19 | Server-side caching | Applies | `/i/*` CDN (1 day); `/api/v1/openapi.json` static | Headers |
| 20 | Lighthouse audit | Applies | `lighthouserc.json` (login, offline; portal pages need a signed-in session, checked manually monthly) | Lighthouse CI |

## Why the first demo felt slow (2026-11-10)

`next dev` compiles each page and API route on its first visit (8–10 s per page on this machine) and ships unminified code. The production build serves the same pages in milliseconds. The demo (`pnpm demo`) therefore always runs a production build. Images are served as stored (no WebP conversion), by owner decision.

## Instant open (2026-11-10, OD-128)

What happens before a click: hovering a Drive/folder link or a folder loads its first page; when a folder opens, its first 8 sub-folders load while the browser is idle (2 at a time); resting 150 ms on a file (or selecting it) loads Google's large thumbnail and, for viewable files ≤ 15 MB, the bytes; the viewer opens on that thumbnail and loads the next/previous file; PDFs render from byte ranges with PDF.js. Never on data-saver/2G; at most 2 file loads at once (newest wins).

Measured on the demo (production build, Lighthouse, no saved cache): Drive folder desktop 86 → 99 (CLS 0.268 → 0), Home mobile CLS 0.148 → 0, Home mobile performance 65 → 71 (limited by JS on a throttled phone CPU). With the saved cache a revisited folder renders with 0 API calls.

## Tests

`vitest.config.ts` sets `maxWorkers: 4`: every worker holds its own PGlite database, and unlimited workers ran the full suite out of memory.

## Load test (before launch)

k6 script `e2e/load/api.js` (written; run against staging before launch): 3 API keys × 120 req/min on list/details/links + 20 portal users browsing + 5 concurrent `/d` downloads of a 500 MB file. Pass: p95 within budget, 0 errors except expected 429s, Supabase connections < 40.

## Third-party scripts

None in the browser. Fonts are system fonts (Segoe UI Variable on Windows) with Inter fallback via `next/font` (self-hosted, ~30 KB).

## Caching table

| What | Where | TTL | Cleared by |
|---|---|---|---|
| Google access token per Drive | memory + Postgres `cache_entries` key `drive:{id}:at` (encrypted) | expires_in − 300 s (min 60 s) | disconnect, invalid_grant, expiry |
| Rate-limit windows | Postgres `rate_limits` (fixed window) + memory deny list | 1 min (unlock 10 min) | window end; purged daily |
| User grants (Drive + folder), settings | per API request (AsyncLocalStorage memo) | one request | request end — never stale across requests |
| Session status for page redirects | JWT cookie (`statusCheckedAt`) | 60 s | sign-in; API routes always re-read the user |
| Platform theme (Settings → Appearance) | per server instance | 30 s | save on that instance; others within 30 s |
| Folder items (browser) | TanStack Query | stale 30 s, kept 10 min | mutations invalidate; hover prefetch fills it |
| Other client data (drives, me, dashboard) | TanStack Query | stale 60 s–5 min, kept 10 min | mutations invalidate; no refetch on window focus |
| Thumbnails | browser (`private`, ETag) | 7 days (`max-age=604800`) when the file has a Drive version, else 1 day | Drive version change |
| `/i/*` image bytes | browser + Vercel CDN (`public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800`) | 1 day, plus 7 days stale-while-revalidate | a revoked link stops within a day |
| Public link hits (`/s`, `/i`, `/r`, upload) for member-created links | per request | creator check adds the creator's user row (cached 10 s per instance) and its scope queries; owner and API-key links skip it | – |
| `/r/*` raw links, `/d/*` signed links | not cached (`private, no-store`) | – | revoke / expiry act on the next request |
| Saved folder lists, Drives, me, dashboard (names/metadata only) | localStorage `od-query-cache-v1` | 24 h; shown at once, refreshed when stale | sign-out, login page, another user signing in |
| File bytes for the viewer | browser HTTP cache (URL has file version + user id) | 10 min (`private, max-age=600`) | new Drive version → new URL |
| Viewer code (PDF.js, Word, Excel, code) | browser, loaded when idle if the folder has such files | until new build | deploy |
| App shell | Service worker | until new version | SW cache name bump |
| Drive quota `quota:<driveId>` (used/total for upload placement) | memory + Postgres `cache_entries` | 60 s | expiry; a finished upload bumps it; Google about refresh rewrites it |
| Round-robin pointer `rr:<userId>` (last Drive used) | Postgres `cache_entries` only (never memory, so all servers agree; written inside the reservation transaction) | 30 days | next plan overwrites it; rollback of a failed plan restores it |

## OD-137 smart storage
- `client-zip` is loaded on demand (dynamic import on the first "Download as ZIP"), so it is not in the explorer's first-load JS.
- The upload list is virtualised (only visible rows render), so a 5000-file project stays smooth.
- Queries (folder items, drives, storage pool) are refreshed once when the whole upload queue finishes, not per file.
- A plan costs one transaction plus at most one Google quota call per Drive (60 s cache); folders are created once each, parents first.

## Bandwidth note

`/d` and `/api/v1/files/:id/content` stream through Vercel functions; every downloaded GB counts toward Vercel data transfer. Alert at 500 GB/month (prd §12). If social publishing volume grows, add a dedicated streaming host — the token format does not change.

## OD-136 Phase F (24 Nov 2026)
- The portal layout has **no Suspense boundary** around the shell: the real frame and page are in the server HTML (a fallback made React reveal content 2–2.3 s late).
- /team prefetches `["teams"]` and `["admin-users"]` on the server (owner/admin only); TeamTable stays a client-only chunk. First Load JS: /team 155 kB, /settings 207 kB (over 200 kB, open), /drive 245 kB.
- Open: Drive folder and search pages (/drive/<id>) fetch items on the client — LCP 2.4–4.0 s on throttled mobile; server prefetch of the first page of items is the next step.
- postcss pinned ≥ 8.5.18 via `pnpm.overrides` (build-time advisories).

### OD-137 Lighthouse follow-ups (30 Nov 2026)
- `/upload` prefetches the storage pool on the server (`["storage-pool"]`, client staleTime 60 s = server quota cache) so the free-space line and the mode choice are in the first HTML; real-throttled LCP 1.8–2.2 s.
- `/custom/<id>` prefetches folder detail + first page of files; the address bar reads the detail from the cache without creating a query (an empty query blocked render-time hydration → header appeared after hydration → CLS 0.164). Now CLS 0, LCP 1.7–1.9 s.
- Remaining: Total Blocking Time 0.5–1.4 s on a 4× slowed CPU from the shared portal layout JavaScript (all signed-in pages); first-load JS /custom 251 kB, /upload ~219 kB, /settings 210 kB (budget 200 kB for non-explorer pages).
