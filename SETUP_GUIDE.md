# Open Drive: setup guide (making it live)

For the developer who will deploy Open Drive. First install the packages (`INSTALL_PACKAGES.md`), then follow these steps in order. Allow about 1–2 hours, most of it in the Google Cloud and Vercel consoles.

**What Open Drive is:** a private website that shows every company Google Drive in one Windows-11-Explorer-style portal, plus an API (`/api/v1`) for EG Automation and public raw file links. Files always stay in Google Drive; the app keeps an index of them in Postgres.

**Stack:** Next.js 15 on **Vercel** · **Supabase Postgres** (database only; no Supabase Auth or Storage) · **Upstash Redis** · **Google Drive API** with Google sign-in (Auth.js).

**Read first:** `README.md` (short version of this guide). The docs in `docs/` explain everything in depth:

| File | Contents |
|---|---|
| `prd.md` | features F1–F27 with acceptance criteria |
| `architecture.md` | every route, table and env variable |
| `rules.md` | coding rules |
| `design.md` | design tokens |
| `performance.md` | budgets and caching |
| `memory.md` | decisions, known issues and gotchas |
| `openapi.json` | API contract |

---

## Step 0. What the owner gives you

| Item | Value |
|---|---|
| Owner Google account | `sharmasaurabh2604@gmail.com` (becomes owner automatically on first Google sign-in) |
| Domain | e.g. `drive.<company-domain>`, the one you will point at Vercel |
| Access | Supabase, Google Cloud, Vercel and Upstash accounts (or invites to the company's) |

Never put real secrets in the code, the zip, chat or email. They live only in Vercel environment variables and your local `.env.local`.

---

## Step 1. Supabase (database)

1. supabase.com → **New project**, e.g. `open-drive-prod`, region **Mumbai (ap-south-1)**. Save the database password.
2. **Project Settings → Database → Connection string**:
   - **Transaction pooler**, port **6543** → `DATABASE_URL` (used by the app on Vercel).
   - **Session pooler** or **direct**, port **5432** → `DATABASE_URL_DIRECT` (used only for migrations).
3. Don't create tables by hand; step 6 does it. The migrations also switch on row-level security for every table, so Supabase's public anon key can read nothing. Never add that key to this app.

## Step 2. Google Cloud (sign-in + Drive access)

1. console.cloud.google.com → new project → **APIs & Services → Library → Google Drive API → Enable**.
2. **OAuth consent screen**:
   - User type **External**.
   - Scopes `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive`.
   - Then **Publish app** ("In production"). In "Testing" mode, Drive connections expire after 7 days. Google may ask for verification because of the Drive scope; start this early.
3. **Credentials → Create OAuth client ID → Web application**:
   - Authorized JavaScript origins: `https://<domain>` (and `http://localhost:3000` for local testing).
   - Authorized redirect URIs (all four):
     - `https://<domain>/api/auth/callback/google`
     - `https://<domain>/api/v1/drives/connect/callback`
     - `http://localhost:3000/api/auth/callback/google`
     - `http://localhost:3000/api/v1/drives/connect/callback`
4. Copy the client ID and client secret → `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`.

## Step 3. Upstash Redis

Vercel → **Storage → Marketplace → Upstash Redis** → connect it to the project. This adds `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` automatically. Redis caches Google access tokens and holds the rate limits.

## Step 4. Generate the secrets

The fastest way:

```bash
node scripts/setup-env.mjs
```

It writes `.env.local` with every secret generated and lists the six account values you still have to paste in (Google ID/secret, the two Supabase URLs, the two Upstash values).

Or generate them by hand:

```bash
openssl rand -base64 32   # AUTH_SECRET
openssl rand -base64 32   # ENCRYPTION_KEY (must decode to exactly 32 bytes)
openssl rand -hex 32      # CRON_SECRET
openssl rand -hex 32      # API_KEY_PEPPER
openssl rand -hex 32      # DOWNLOAD_SIGNING_KEY
```

### All environment variables (full list with comments in `.env.example`)

| Variable | Value |
|---|---|
| `AUTH_SECRET` | generated |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | from step 2 |
| `DATABASE_URL` | Supabase transaction pooler, port 6543 |
| `DATABASE_URL_DIRECT` | Supabase session/direct, port 5432 |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | from step 3 |
| `ENCRYPTION_KEY` | generated (32 bytes base64). **Never change it after go-live**: stored Google tokens become unreadable and every Drive must be reconnected. |
| `CRON_SECRET` | generated |
| `API_KEY_PEPPER` | generated. Changing it invalidates every API key. |
| `DOWNLOAD_SIGNING_KEY` | generated. Changing it kills every outstanding `/d` link, which is safe since they last 24 h at most. |
| `OWNER_EMAIL` | `sharmasaurabh2604@gmail.com` |
| `NEXT_PUBLIC_APP_URL` | `https://<domain>`, no trailing slash |

**Never set `DEMO_LOGIN` on Vercel or any server.** It only exists for the local `pnpm demo`. The code refuses it on Vercel and on any non-localhost URL anyway.

## Step 5. Vercel

1. Push this code to a GitHub repository (the owner's is `Srbh007/open-drive`; this zip is newer than what is on GitHub, so commit it there, e.g. on a branch, and merge to `main`), then **Vercel → Add New Project → Import** it. Framework preset: Next.js. Install command: `pnpm install`. Build command: `pnpm build`.
2. Plan: **Pro**. The crons run every minute and functions need up to 800 s for large downloads.
3. **Settings → Environment Variables**: every variable from step 4, for **Production** (and Preview if you use previews; ideally with a separate Supabase project).
4. **Settings → Functions**: **Fluid compute ON**.
5. **Firewall → Custom rule**: *If request path starts with `/d/` **or** `/r/` → **Bypass*** (skip challenges). Instagram/Meta's downloader cannot solve challenges; without this rule, posting to Instagram fails.
6. **Domains**: add the domain and set the DNS records Vercel shows. HTTPS is automatic.
7. Crons are read from `vercel.json`, so there's nothing to set up:

   | Cron | Schedule |
   |---|---|
   | Sync | every 5 min |
   | Webhooks | every 1 min |
   | Push channel renew | every 6 h |
   | Cleanup | daily |

## Step 6. Database migrations (once, and after any schema change)

From your computer, with the **direct** (5432) URL:

```bash
# macOS/Linux/Git Bash
DATABASE_URL_DIRECT="postgres://postgres.xxxx:PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres" pnpm db:migrate

# Windows PowerShell
$env:DATABASE_URL_DIRECT="postgres://...:5432/postgres"; pnpm db:migrate
```

Migrations are in `drizzle/`:

| Migration | Contents |
|---|---|
| `0000` | baseline (frozen, never edit) |
| `0001` | search + row-level security |
| `0002` | folder access |

Later schema changes need `pnpm db:generate`, which creates a new forward migration.

## Step 7. Deploy and first sign-in

1. Vercel → **Deploy** (or push to `main`).
2. The owner opens `https://<domain>` → **Continue with Google** with `sharmasaurabh2604@gmail.com`. They are now **owner**, approved automatically, and nobody can demote, suspend or remove them.
3. **Settings → Drives → Connect Drive**, once for every company Google account. Sign in to that account in the Google window. Each Drive appears under **This PC**, and the first scan runs in the background; big Drives take a few cron runs.
4. Team members sign in with Google and wait on "Waiting for approval". The owner or an admin goes to **Team** → approve → role → Drive access (Can see / Can edit) and/or **Folder access**.

## Step 8. Connect EG Automation (when needed)

1. In a Drive, create a folder `Social Content` → right-click → **Set up social folders** (creates Inbox / Ready / Published / AI Generated).
2. **Settings → API keys → Create**:
   - Name `EG Automation`.
   - Scopes `files:read`, `links:create` (add `files:write`, `webhooks:manage` if needed).
   - Folder `Social Content`, expiry 90 days.
   - Copy the key straight away: it is shown once.
3. Give EG Automation the key, the base URL and `docs/openapi.json` (also served at `/api/v1/openapi.json`).
4. Test the key:

   ```bash
   scripts/acceptance.sh https://<domain> od_live_… <folder-id>
   ```

## Step 9. Go-live checklist

- [ ] `pnpm verify` passes on your machine. It runs typecheck, lint, rules, 191 tests and the build.
- [ ] Owner signs in with Google and lands as owner. A second Google account lands on "Waiting for approval".
- [ ] A Drive connects, and files appear within a few minutes.
- [ ] Opening a photo, a PDF and a video works, and videos seek.
- [ ] Share → Copy raw link: the link opens in a private/incognito window and returns the file itself.
- [ ] Revoking that link on the **Links** page makes it stop working.
- [ ] A Viewer can't upload, rename or delete. A folder-only user sees only their folder.
- [ ] Vercel → Crons shows sync and webhooks running without errors.
- [ ] The Firewall bypass for `/d/` and `/r/` is active.
- [ ] Vercel bandwidth alert set at 500 GB/month: file downloads stream through Vercel.

## Step 10. Before or soon after launch (from the latest code review and security audit)

These are known, documented and not blocking a first launch, but should be scheduled:

**Security (medium):**
- Share links and API keys keep working after their creator loses access.
- Passwords are ignored on `/r` and `/i` links.
- A revoked `/i` image link stays in Vercel's CDN cache for up to a year. Lower `s-maxage`, or purge on revoke.

**Reliability:**
- After a Drive reconnect, files deleted meanwhile stay in the index.
- Cron sync ordering lets one Drive starve the others.
- Google create/copy calls are retried after errors, which can duplicate folders.
- Delete → Undo leaves the file's share links revoked.

**Hardening:**
- Move the CSP from `'unsafe-inline'` to nonces.
- Add the HSTS and Referrer-Policy headers.

More detail and other known issues are in `docs/memory.md` → "Known issues and gotchas".

## Operations

- **Logs:** Vercel → Logs.
- **API key usage:** Settings → API keys → Usage.
- **Webhook failures:** Settings → Webhooks.
- **Leaked API key:** Settings → API keys → **Rotate** (the old key stops at once).
- **Kill every signed `/d` link at once:** change `DOWNLOAD_SIGNING_KEY`.
- **Retention** (daily cron): API request log 30 days, file events 90 days, webhook deliveries 7 days.
- **Local development:**
  1. `cp .env.example .env.local`, then fill it in (use a separate Supabase dev project).
  2. Run `pnpm db:migrate`.
  3. Run `pnpm dev` → http://localhost:3000.
