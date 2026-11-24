# OD-136 · Audit fixes (security, speed, accessibility, docs) — decisions and implementation plan

Status: built, tested (351 tests green), reviewed APPROVE for A, B, C, E. Plan written 24 Nov 2026 → **Approved 24 Nov 2026** ("you can start building now"). Order changed: A, B, C in parallel → E → D.

Source: audits of `main` on 24 Nov 2026 (static checks, CTO/security, network + performance, Lighthouse mobile).

## Decisions (owner's words, 24 Nov 2026)

| # | Decision | Why |
|---|---|---|
| D1 | **Not doing:** per-IP sign-up limit, per-link password-guess cap, "/d download link needs edit rights", "API responses no-store". | Owner, 24 Nov: remove from implementation. Personal app, small group. |
| D2 | **No email verification.** Google sign-in is the trusted way in; email + password is a small convenience login. People set or change their password themselves in Settings. | Owner, 24 Nov. Checked the same day on the demo: set, wrong-current (403), change (old session ends), old password refused, new password works, short password refused. |
| D3 | Files stay in Google Drive; Open Drive is a web app (installable). It **cannot** appear in Windows File Explorer like OneDrive — Windows allows that only for native sync apps. Parked; options: Google Drive for desktop, or a WebDAV endpoint later. | Windows platform limit. |

| D4 | **Forgotten password:** (a) the owner, or the admin of a team the person is in, sets a temporary password from the Team screen; (b) or the person signs in with Google and sets a new password in Settings without typing the old one. Both end the person's other sessions. | Owner, 24 Nov: "owner or admin can reset … or they can also log in with Google and they can reset themselves". |

## Phases (NTF cards)

Start order: **A, B and C run in parallel** (no shared files). **E** after C (shares `auth.ts` and `TeamTable.tsx`). **D** last (docs describe the result).
Each phase: Opus builder → Sonnet tester (full suite, 4 workers) + independent Opus reviewer → fix → loop until **APPROVE**.
Gate: typecheck, lint, rules, all tests, build green + APPROVE. Rollback: one commit per phase on branch `feat/od136-audit-fixes`; revert the commit (Vercel keeps the previous deployment for instant rollback).

### Phase 0 — checks before code (planner)
- next-auth 5.0.0-beta.32 changelog: breaking changes since beta.25 (session callback, Credentials `authorize`, middleware). ✅ versions exist: next-auth beta.32, next 15.5.29.
- Owner answer to Q1.

### Phase A — security (Opus builder A)
| File | Change | Existing? |
|---|---|---|
| `package.json`, `pnpm-lock.yaml` | next-auth `5.0.0-beta.32`, next `15.5.29` (fixes 3 critical + high advisories) | **changes existing** |
| `src/middleware.ts` | Signed-in means `req.auth?.user?.id` exists, not just "some session object" (advisory pattern) | **changes existing** |
| `src/server/services/share-links.ts` | (1) Changing/revoking a link needs edit rights on the file now (owner: any link). (2) A password on `raw`/`image` links is refused (422) instead of silently ignored. (3) Asking for a protected link when an unprotected one exists says so instead of returning the old one quietly. (4) Bulk links: load files and existing links in one query each, not ~5 per file. | **changes existing** |
| `src/server/services/share-links.ts` (`getLinkTarget`) | One check used by every public link (`/s`, `/r`, `/i`, upload-session): the link's creator must still be approved and still able to read the file (edit for upload links); otherwise 410 "no longer available". Owner-created and API-key links always pass. (Built in `getLinkTarget`; there is no `link-access.ts`.) | **changes existing** |
| `src/app/r/[slug]/[filename]/route.ts`, `src/app/i/[slug]/route.ts`, `src/app/s/[slug]/page.tsx`, `src/app/api/v1/public/s/[slug]/*/route.ts` | Call that check (no other change). `s/[slug]/page.tsx` also gets its purpose line. | **changes existing** |
| tests (Sonnet) | creator removed from team → their links 410; non-editor cannot PATCH a link; password on raw link → 422; bulk links still correct | new |

### Phase B — hardening (Opus builder B)
| File | Change | Existing? |
|---|---|---|
| `src/app/i/[slug]/route.ts` | — (owned by A); CDN time change goes in A's brief: `s-maxage=86400, stale-while-revalidate=604800` so a revoked image stops within a day | — |
| `src/server/services/uploads.ts` | `completeDirect` checks Drive access **before** calling Google | **changes existing** |
| `src/lib/sanitize-dom.ts` | Remove `<style>` blocks from rendered .docx (they could restyle the app) | **changes existing** |
| `src/server/ssrf.ts` | Unwrap hex-form IPv4-mapped IPv6 addresses (`::ffff:a00:1`) and check the IPv4 inside; fail closed on anything unparseable. No `::ffff:0:0/96` BlockList rule: Node's BlockList matches every IPv4 address against it, which blocked all IPv4 | **changes existing** |
| `src/server/services/cron.ts` | Daily cleanup also retries due webhook deliveries (no 1-minute cron on Hobby) | **changes existing** |
| tests (Sonnet) | uploads access-before-Google, sanitize strips style, SSRF range, cleanup calls delivery | new |

### Phase C — speed + accessibility (Opus builder C)
| File | Change | Existing? |
|---|---|---|
| `src/server/auth.ts` | jwt callback reads status/session version through the 10 s user cache (`user-cache.ts`) instead of its own query → one DB trip saved on most API calls | **changes existing** |
| `src/app/(portal)/team/page.tsx`, `src/app/(portal)/settings/page.tsx`, `src/app/(portal)/upload/page.tsx` | Heavy panels load with `next/dynamic` (code split) → smaller first load, LCP under 2.5 s | **changes existing** |
| `src/components/admin/TeamTable.tsx`, `src/components/admin/TeamsPanel.tsx`, settings select boxes | `aria-label` on every select trigger (Lighthouse "button-name") | **changes existing** |
| `/drive` menu trigger (CommandBar/DetailsPane dropdown) | Touch target at least 24×24 (44 on touch) | **changes existing** |
| `vitest.config.ts` | `maxWorkers: 4` (full suite ran out of memory with unlimited workers) | **changes existing** |
| check | Lighthouse mobile again on /login, /drive, /team, /settings: perf ≥ 80, a11y ≥ 90, LCP < 2.5 s. Result: code split helped `/team` only; the shared portal layout (~225 kB gzip) is the remaining LCP cost | — |

### Phase D — docs and rule fixes (Sonnet)
| File | Change | Existing? |
|---|---|---|
| `docs/architecture.md` | Fix drift: password can't create the owner; suspension applies within 10 s; `GET /appearance` needs a session; remove `POST/DELETE /favorites`, `POST /admin/users`; add `CONTACT_EMAIL`; Hobby plan + 2 daily crons; link-creator check | **changes existing** |
| `docs/performance.md` | Thumbnail browser cache = 7 days; `/i` CDN = 1 day | **changes existing** |
| `src/server/{crypto,audit,log}.ts`, `src/server/google/{oauth,drive,changes,limit,permissions}.ts` | Purpose line; `console.warn` in `oauth.ts` → `log.warn` | **changes existing** (comments/log only) |
| `src/components/pwa/RegisterSW.tsx` | `console.error` removed (silent fail is fine for SW registration; comment why) | **changes existing** |
| `docs/memory.md`, `docs/task.md` | Audit results with date; decisions D1–D3 | **changes existing** |

### Phase E — forgotten passwords (D4)
| File | Change | Existing? |
|---|---|---|
| `docs/architecture.md` | New route + session field documented first | **changes existing** |
| `src/app/api/v1/admin/users/[id]/password/route.ts` | `PUT` session, role admin, body `{ newPassword }` → `resetPassword(actor, id, body)` | **new route** |
| `src/server/services/auth-credentials.ts` | `resetPassword(actor, userId, input)`: owner → anyone except the owner; admin → only members of teams they lead (same rule as `assertManages`); sets hash, raises session_version, audit `user.password_reset`. `changePassword`: when this session came from **Google sign-in**, the current password is not needed. | **changes existing** |
| `src/server/auth.ts`, `types/next-auth.d.ts` | Token and session carry `via: 'google' | 'password' | 'demo'` (how this session signed in), set once at sign-in. The "no current password" shortcut applies only within 15 minutes of a Google sign-in (`GOOGLE_REAUTH_MS`); an older session gets 403 asking to sign in with Google again | **changes existing** |
| `src/app/api/v1/me/route.ts` / `services/users.ts currentUser` | `/me` adds `signedInWithGoogle` so Settings hides the "current password" box | **changes existing** |
| `src/components/admin/TeamTable.tsx` | "Reset password" action (owner, and admin for their members) → generated temporary password shown once with Copy | **changes existing** |
| `src/components/settings/PasswordForm.tsx` | No "current password" box when signed in with Google | **changes existing** |
| tests (Sonnet) | owner resets anyone but owner; admin only own members (403 otherwise); user 403; old sessions end; temp password signs in; Google session changes without current; password session still needs it | new |

## Not changing (and why)
- CSP nonces instead of `'unsafe-inline'`: bigger Next.js change; parked, recorded in memory.md.
- Removing Google "writer" permission when portal access is revoked: needs a Google permissions sweep; parked.
- Live network checks (TLS, headers on the real domain, cookie flags): need the live URL from the owner.

## Approval needed
Reply **"Approve, start"** (A, B, C in parallel, then D), and answer Q1.

### Phase F — paint real content from the server (LCP) · approved 24 Nov 2026 ("complete everything")
Finding (Lighthouse mobile, LCP phases): server answers in ~30 ms, nothing render-blocking, but **render delay is 2.4–3.0 s**: the portal shell sends `ShellSkeleton` in the HTML and draws the real frame and page only after JavaScript hydrates (and `/team` panels are `ssr: false`). Goal: the first meaningful content (shell frame, Drive list, Team/Settings headings and text) is in the server HTML, so LCP < 2.5 s on mobile without layout shift.
| File | Change | Existing? |
|---|---|---|
| `src/components/explorer/ExplorerShell.tsx`, `use-place.ts`, `location.ts`, `NavPane.tsx`, `AddressBar.tsx` | Make the shell render on the server (find what forces the Suspense fallback — client-only APIs, `window`, store reads — and make them SSR-safe), keep the restore-cache/prefs logic after hydration | **changes existing** |
| `src/app/(portal)/layout.tsx` | Keep server prefetch; Suspense fallback only as a last resort | **changes existing** |
| `src/app/(portal)/team/page.tsx`, `settings/page.tsx` | Static headings/descriptions rendered by the server; heavy interactive parts still split | **changes existing** |
| tests (Sonnet) + Lighthouse | HTML of /drive contains Drive labels; no hydration errors in the browser console; LCP < 2.5 s, CLS < 0.1 | — |
| `pnpm.overrides` in `package.json` | `postcss` ≥ 8.5.18 (build-time advisories) | **changes existing** |

## Release check · 25 Nov 2026 (before merging into main)

| Check | Result |
|---|---|
| New commits on `main` since base `e3d6148` | 0 — merge is a fast-forward, no conflicts (`git merge-tree`) |
| Other branches with work not in `main` | 0 (perf-legal-pages, profile-api-links, v3-access-roles-teams) |
| Clean checkout of the pushed branch, `pnpm install --frozen-lockfile` | typecheck, lint, rules, **361/361 tests**, build all green |
| Database migrations in this release | none — nothing to run on Supabase |
| New required env vars / `vercel.json` changes | none (`CONTACT_EMAIL` stays optional) |
| `maxDuration = 300` | already used by 6 live routes on `main` — allowed on this project |
| next-auth beta.25 → beta.32 session cookies | old cookies decode with the new version (tested both cookie names) — **no forced sign-out** |
| Known effect | sessions from before the deploy have no `via`, so a password change asks for the old password until the person signs in again |

**Merge:** fast-forward `main` to `feat/od136-audit-fixes` (PR → "Rebase and merge" or "Create a merge commit"); Vercel deploys `main`.
**After deploy (live checks):** `/login` and `/privacy` 200; `curl -sI https://open-drive.electroglobal.in/login` shows CSP, HSTS, `x-vercel-id: bom1`; sign in with Google as owner → Team → Reset password on a test member; open a share link created by a removed member → 410; `/drive` paints in under ~2.5 s on a phone; Vercel logs show no errors for 5 minutes.
