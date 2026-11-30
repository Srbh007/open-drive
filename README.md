# Open Drive

Private Windows-Explorer-style portal for every company Google Drive, plus a versioned API (`/api/v1`) for EG Automation and public raw file links.

- **What and why:** `docs/prd.md` · **How:** `docs/architecture.md` · **Rules:** `docs/rules.md` · **Look:** `docs/design.md` · **Speed:** `docs/performance.md` · **Plan:** `docs/task.md` · **Decisions:** `docs/memory.md`
- **API contract for other systems:** `docs/openapi.json` (also served at `/api/v1/openapi.json`)

Stack: Next.js 15 on Vercel · Supabase Postgres (database only) · Google Drive API. Files always stay in Google Drive.

---

## 1. One-time setup (owner)

Full step-by-step version with troubleshooting: `SETUP_GUIDE.md`. No Redis or Upstash is needed; short-lived cache data lives in Postgres.

### 1.1 Supabase (database)
1. Create a project at supabase.com, e.g. `open-drive-prod`, region **Mumbai (ap-south-1)**. Save the database password.
2. **Project Settings → Database → Connection string**:
   - **Transaction pooler** (port **6543**) → `DATABASE_URL` (used by the app).
   - **Session pooler** or direct (port **5432**) → `DATABASE_URL_DIRECT` (used only for migrations).
3. Do not create tables by hand; migrations do it (step 1.5). Row-level security is switched on for every table by the migration, so Supabase's public API keys can read nothing.

### 1.2 Google Cloud (login + Drive access)
1. console.cloud.google.com → new project → **APIs & Services → Library → Google Drive API → Enable**.
2. **OAuth consent screen**: External. Add the privacy policy link `https://<your-domain>/privacy` and terms link `https://<your-domain>/terms`. Add scopes `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive`, then **Publish app** ("In production"). In "Testing" mode Drive connections expire after 7 days.
3. **Credentials → Create OAuth client → Web application**:
   - Authorized JavaScript origins: `http://localhost:3000`, `https://<your-domain>`
   - Authorized redirect URIs (all four; sign-in and Drive connect each need one):
     - `http://localhost:3000/api/auth/callback/google`
     - `https://<your-domain>/api/auth/callback/google`
     - `http://localhost:3000/api/v1/drives/connect/callback`
     - `https://<your-domain>/api/v1/drives/connect/callback`
4. Copy the client id/secret → `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`.

### 1.3 Environment variables
The template is **`env.example`** (committed; every variable has a comment). Copy it to `.env.local` for local work, or paste the values into Vercel → Settings → Environment Variables.

Generate the secrets (keep them only in Vercel / `.env.local`):
```bash
openssl rand -base64 32   # AUTH_SECRET
openssl rand -base64 32   # ENCRYPTION_KEY (must decode to 32 bytes)
openssl rand -hex 32      # CRON_SECRET (at least 16 chars)
openssl rand -hex 32      # API_KEY_PEPPER (at least 32 chars)
openssl rand -hex 32      # DOWNLOAD_SIGNING_KEY (at least 32 chars)
```
`OWNER_EMAILS=you@example.com` (comma-separated; the owner signs in with Google first) · `NEXT_PUBLIC_APP_URL=https://<your-domain>` (**exactly** the site's address, no trailing slash; otherwise Google refuses browser uploads). Redeploy after changing any variable on Vercel.

### 1.4 Vercel
1. Import the GitHub repo.
2. Settings → Environment Variables: every variable from `env.example` (Production and Preview).
3. Settings → Functions: **Fluid compute on** (routes use `maxDuration` 300). Region `bom1` is already set in `vercel.json`.
4. **Firewall → Custom rule:** "If request path starts with `/d/` **or** `/r/` → **Bypass** (skip challenges)". Instagram/Meta's downloader (`facebookexternalhit`) cannot solve challenges; without this rule publishing fails.
5. Domains: add your domain; HTTPS is automatic.
6. Crons are read from `vercel.json`: two daily jobs (cleanup + catch-up sync, push channel renew). Set `CRON_SECRET`. Drive sync otherwise runs by itself (see 1.6).

### 1.5 Database migrations
```bash
pnpm install
DATABASE_URL_DIRECT="postgres://...:5432/postgres" pnpm db:migrate   # applies 0000-0006
```

### 1.6 First sign-in and Drive sync
1. Open the site, **Continue with Google** using an address from `OWNER_EMAILS` → you are the **owner**, approved automatically.
2. **Settings → Drives → Connect Drive** for each Google account (sign in to that account in the Google window). Each one appears under **This PC** as a disk. Its first scan starts by itself; big Drives take a few minutes. Opening Open Drive keeps Drives in sync, the **Sync** button at the top syncs now, and a daily job catches up. If files don't show, wait or press Sync, then check Vercel logs for "Initial scan".
3. Team members sign in → they wait on "Waiting for approval" → **Team** → approve, add them to a team (team leads become **admin**), tick **Can see / Can edit** per Drive.

### 1.7 Connect EG Automation
1. In a Drive, create a `Social Content` folder → right-click → **Set up social folders** (creates Inbox / Ready / Published / AI Generated).
2. **Settings → API keys → Create**: name `EG Automation`, scopes `files:read`, `links:create` (add `files:write`, `webhooks:manage` when needed), folder `Social Content`, expiry 90 days. Copy the key **now**: it is shown once.
3. Give EG Automation the key, the base URL and `docs/openapi.json`.
4. Check it: `scripts/acceptance.sh https://<your-domain> od_live_… <folder-id>`.

---

## 2. See it running in 2 minutes (local demo, no accounts needed)

```bash
pnpm install
pnpm demo
```

This starts a real Postgres on your PC with demo Drives, folders, files, people and links, builds the app in production mode (first run only) and serves **http://localhost:3000**. Use the **Demo sign-in** buttons on the login page:

| Button | What you see |
|---|---|
| Owner | Everything: all Drives, Team (approve people, Drive + folder access), Settings incl. Appearance, API keys, Webhooks |
| User (whole Drives) | Marketing (edit) and Product Images (view only) |
| Folder access only (Ravi) | Only `Marketing › Social Content › Ready`; nothing else exists for him |
| New member | "Waiting for approval" until the owner approves |

Demo sign-in exists only when the app runs on `http://localhost` with `DEMO_LOGIN=1` and never on Vercel. File previews and raw-link downloads need a real Google Drive, so in the demo they show icons and errors instead of file contents; everything else works. Data lives in `~/.opendrive-demo-db` (delete the folder to start fresh); `pnpm demo --rebuild` rebuilds after code changes.

## 3. Development

```bash
cp env.example .env.local       # fill in values (a separate Supabase dev project is recommended)
pnpm install
pnpm db:migrate                 # with DATABASE_URL_DIRECT set
pnpm dev                        # http://localhost:3000
```

Quality gate before every PR (CI runs the same):
```bash
pnpm verify                          # typecheck + lint + check:rules + test + build
pnpm exec playwright test            # production-server smoke tests (after pnpm build)
```
Node **22.15+** is required (older 22.x fails the test runner). Tests use an in-memory Postgres (PGlite) with the real migrations; Google is always mocked.

## 4. Everyday features

| Want to… | Do this |
|---|---|
| Give anyone a direct file URL (jpg, mp3, mp4, csv, xlsx, pdf…) | Select the file → **Share ▾ → Copy raw link** → `https://<domain>/r/<code>/<file-name.ext>`. Revoke it on the **Links** page. |
| Links for many files at once (for a sheet) | Select files (Ctrl/Shift-click or Ctrl+A) → **Share ▾ → Copy edit/raw/image links for N files** → paste into Google Sheets/Excel: names and links fill two columns |
| Change colours, font, corners for everyone | **Settings → Appearance** (owner). Everyone picks Light/Dark/System there too |
| Share a page where people can view or upload | **Share ▾ → Copy link** (`/s/...`) |
| Image URL for Amazon / product pages | **Share ▾ → Copy image link** (`/i/....jpg`) |
| Let EG Automation post a video to Instagram | EG calls `POST /api/v1/files/{id}/links` → gets a 1-hour `/d/...` link |

## 5. Operations

- Logs: Vercel → Logs. API key calls: Settings → API keys → Usage. Webhook failures: Settings → Webhooks.
- Rotate a leaked API key: Settings → API keys → Rotate (old key stops immediately).
- Change `DOWNLOAD_SIGNING_KEY` to kill every outstanding `/d` link at once (they last at most 24 h anyway).
- Retention (daily cron): API request log 30 days, file events 90 days, webhook deliveries 7 days.
