# Rules · v2.0 (company core + Next.js add-on + Open Drive specifics)

Nov 9, 2026 · Owner: CTO. Every rule is checked by a tool or the reviewer. If a rule blocks your task, stop and ask; never work around it.

## Core (company, unchanged)

1. Plan first: no code without an approved plan in `task.md`.
2. Business logic only in backend services (`src/server/services`); never duplicated in the frontend.
3. No hardcoding: values in config/env (`src/env.ts`, `settings` table), text in constants (`src/lib/messages.ts`), styles in tokens (`src/styles/tokens.css`).
4. Short code: reuse first; files < 400 lines, functions < 50; a one-line change stays one line.
5. Naming: PascalCase components, camelCase functions/variables, UPPER_SNAKE constants, kebab-case folders/routes, snake_case plural tables, is/has/can booleans.
6. Errors: typed `AppError`, one central handler (`defineRoute`), user-friendly message, error boundary per page, no empty catch.
7. API: standard response `{ success, data, error, meta }`, Zod validation, pagination (max 100), `/api/v1/`.
8. State: server data via TanStack Query (`src/lib/api-client.ts`), UI-only state in the explorer store.
9. CSS: only `tokens.css` variables (through Tailwind theme names) and `globals.css` helpers. No hex colours in components.
10. Comments: purpose line per file, why-comment per service function.
11. Security: validate input, parameterised queries (Drizzle / `sql` template only), rate limits, security headers, RBAC in the backend, no secrets/tokens/keys in code or logs, personal data per DPDP Act 2023.
12. Performance: follow `performance.md` budgets.
13. No dead code, commented-out blocks or `console.log` (only `src/server/log.ts` writes to the console).
14. AI tools: plan first, review every line, explain every line.
15. AI features: not applicable (no AI in Open Drive).
16. Docs: a PR that changes routes, models, tokens or budgets updates the matching docs file (and `docs/openapi.json` for §5.1 routes) in the same PR.

## Stack add-on: Next.js 15 + Supabase Postgres + Vercel

- Server components by default; `"use client"` only for interaction.
- TypeScript `strict`. No `any`, no non-null `!`; every `as` cast has a comment saying why it is safe.
- `src/server/**` files start with `import 'server-only'`. Client code never imports `src/server`.
- Environment only through `src/env.ts`.
- Database only through `src/server/db` (postgres-js on the Supabase **transaction pooler**, `prepare: false`). Migrations with drizzle-kit against `DATABASE_URL_DIRECT`; an applied migration is never edited.
- Every route file is one `defineRoute({ auth, scope?, params?, query?, body?, handler })` call. Byte routes use `defineByteRoute`. No hand-written error JSON.
- Supabase is a database only: no Supabase Auth, no Supabase Storage, no client-side Supabase keys, RLS enabled with **no** policies (the anon key can read nothing).

## Open Drive specifics

- **Tokens and keys:** Google refresh/access tokens, API key secrets, webhook secrets and upload session URLs never reach the client or logs. Refresh tokens, webhook secrets and session URLs are encrypted with AES-256-GCM (`crypto.ts`). API keys are stored as peppered SHA-256 hashes.
- **Ids:** Google file ids never appear in URLs, responses or client props. Use `files.id` and slugs.
- **Access:** every non-public route goes through `assertFileAccess` / `assertDriveAccess` with the resolved actor. A route must never trust an id from the client without loading the row and checking it.
- **Google API:** `fetch` from `src/server/google/*` only; always a `fields` parameter; loop `pageToken`; backoff on 403-rate/429/5xx honouring `Retry-After`; ≤ 3 in flight per Drive; never store `thumbnailLink`.
- **Streaming:** forward `Range`; return `upstream.body` unbuffered; pass `req.signal`; never `arrayBuffer()` a whole file. Exception: the relay upload chunk (≤ 4 MiB).
- **Caching:** user data `private`; only `/i/*` is `public`; `/d/*` is `private, no-store`.
- **Outbound HTTP to user-supplied URLs** (webhooks) goes through `ssrf.ts`: https only, resolve DNS, reject private/loopback/link-local/CGNAT/metadata ranges, no redirects, 10 s timeout.
- **Audit:** approvals, role changes, Drive connect/disconnect, API key create/rotate/revoke, webhook create/delete, link create/revoke/view, uploads through links, deletes.

## Testing

- Vitest for every service function with logic; PGlite-backed tests for SQL (folder scope CTEs, key lookup, events). Google is mocked; tests never call real Google.
- Every §5.1 route has a contract test (status codes + envelope shape).
- Playwright smoke per feature area in `e2e/`.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` pass before a PR.

## Git

- Branch `feat/<area>-<slug>`; Conventional Commits; no force pushes; no direct commits to `main`.

## How each rule is checked

| Rule | Checked by |
|---|---|
| 2, 3, 4, 9, 13 | `scripts/check-rules.mjs` in CI (file length, hex colours in components, console.log, process.env outside env.ts) + review |
| 5, 6, 7 | ESLint + typecheck + contract tests + review |
| 11 | `pnpm audit`, Gitleaks in CI, review |
| 12 | Lighthouse CI + build size report + review |
| 1, 14, 16 | Human review |
