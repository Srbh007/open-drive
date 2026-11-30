# Open Drive: setup guide (making it live)

For the developer who will deploy Open Drive. First install the packages (`INSTALL_PACKAGES.md`), then follow these steps in order. Allow about 1–2 hours, most of it in the Google Cloud and Vercel consoles.

**What Open Drive is:** a private website that shows every company Google Drive in one Windows-11-Explorer-style portal, plus an API (`/api/v1`) for EG Automation and public raw file links. Files always stay in Google Drive; the app keeps an index of them in Postgres.

**Stack:** Next.js 15 on **Vercel** · **Supabase Postgres** (database only; no Supabase Auth or Storage) · **Google Drive API** with Google sign-in (Auth.js). There is no Redis and no Upstash. Short-lived cache data lives in Postgres.

**Read first:** `README.md` (short version of this guide). The docs in `docs/` explain everything in depth:

| File | Contents |
|---|---|
| `prd.md` | features with acceptance criteria |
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
| Owner Google account | the address(es) that go in `OWNER_EMAILS`; the first one to sign in with Google becomes owner |
| Domain | e.g. `open-drive.electroglobal.in`, the one you will point at Vercel |
| Access | Supabase, Google Cloud and Vercel accounts (or invites to the company's) |

Never put real secrets in the code, the zip, chat or email. They live only in Vercel environment variables and your local `.env.local`.

---

## Step 1. Supabase (database)

1. supabase.com → **New project**, e.g. `open-drive-prod`, region **Mumbai (ap-south-1)**. Save the database password.
2. **Project Settings → Database → Connection string**:
   - **Transaction pooler**, port **6543** → `DATABASE_URL` (used by the app on Vercel).
   - **Session pooler** or **direct**, port **5432** → `DATABASE_URL_DIRECT` (used only for migrations).
3. Don't create tables by hand; step 5 does it. The migrations also switch on row-level security for every table, so Supabase's public anon key can read nothing. Never add that key to this app.

## Step 2. Google Cloud (sign-in + Drive access)

1. console.cloud.google.com → new project → **APIs & Services → Library → Google Drive API → Enable**.
2. **OAuth consent screen**:
   - User type **External**.
   - App home page: `https://<domain>`.
   - Privacy policy link: `https://<domain>/privacy`.
   - Terms of service link: `https://<domain>/terms`.
   - Authorized domain: your domain's top-level part (e.g. `electroglobal.in`).
   - Scopes (all four): `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive`.
   - Then **Publish app** ("In production"). In "Testing" mode, Drive connections expire after 7 days. Google may ask for verification because of the Drive scope; start this early. Set `CONTACT_EMAIL` so the two pages show a contact address.
3. **Credentials → Create OAuth client ID → Web application**:
   - Authorized JavaScript origins: `https://<domain>` and `http://localhost:3000`.
   - Authorized redirect URIs. Add **both** routes for **both** hosts (four in all). Sign-in uses the first route; connecting a Drive uses the second. If one is missing, that action fails with `redirect_uri_mismatch`.
     - `https://<domain>/api/auth/callback/google`
     - `https://<domain>/api/v1/drives/connect/callback`
     - `http://localhost:3000/api/auth/callback/google`
     - `http://localhost:3000/api/v1/drives/connect/callback`
4. Copy the client ID and client secret → `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`.

## Step 3. Generate the secrets

The fastest way:

```bash
node scripts/setup-env.mjs
```

It writes `.env.local` with every secret generated and lists the account values you still have to paste in (Google ID/secret, the two Supabase URLs, `OWNER_EMAILS`, `NEXT_PUBLIC_APP_URL`). It uses `env.example` as the template.

Or generate them by hand:

```bash
openssl rand -base64 32   # AUTH_SECRET
openssl rand -base64 32   # ENCRYPTION_KEY (must decode to exactly 32 bytes)
openssl rand -hex 32      # CRON_SECRET (at least 16 characters)
openssl rand -hex 32      # API_KEY_PEPPER (at least 32 characters)
openssl rand -hex 32      # DOWNLOAD_SIGNING_KEY (at least 32 characters)
```

### Environment variables

The committed template is **`env.example`** (no dot at the start, so Git keeps it). Every variable has a comment there. For local work, copy it to `.env.local`. For production, paste each value into Vercel → Settings → Environment Variables.

| Variable | Value |
|---|---|
| `AUTH_SECRET` | generated |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | from step 2 |
| `DATABASE_URL` | Supabase transaction pooler, port 6543 |
| `DATABASE_URL_DIRECT` | Supabase session/direct, port 5432 (migrations only) |
| `ENCRYPTION_KEY` | generated (32 bytes base64). **Never change it after go-live**: stored Google tokens become unreadable and every Drive must be reconnected. |
| `CRON_SECRET` | generated, at least 16 characters |
| `OWNER_EMAILS` | comma-separated owner emails. The owner signs in with Google first and becomes owner. |
| `NEXT_PUBLIC_APP_URL` | the site's address **exactly** as people open it, e.g. `https://open-drive.electroglobal.in`. No trailing slash. If it differs, Google refuses browser uploads. |
| `CONTACT_EMAIL` | optional; shown on `/privacy` and `/terms` |
| `API_KEY_PEPPER` | generated, at least 32 characters. Changing it invalidates every API key. |
| `DOWNLOAD_SIGNING_KEY` | generated, at least 32 characters. Changing it kills every outstanding `/d` link, which is safe since they last 24 h at most. |

`NODE_ENV` and `VERCEL` are set for you; don't add them. **Never set `DEMO_LOGIN` on Vercel or any server.** It only exists for the local `pnpm demo`. The code refuses it on Vercel and on any non-localhost URL anyway.

After you change any variable on Vercel, **redeploy**. A running deployment keeps the old values.

## Step 4. Vercel

1. Push this code to a GitHub repository, then **Vercel → Add New Project → Import** it. Framework preset: Next.js. Install command: `pnpm install`. Build command: `pnpm build`.
2. **Settings → Environment Variables**: every variable from step 3, for **Production** (and Preview if you use previews; ideally with a separate Supabase project).
3. **Region:** `bom1` (Mumbai). It is already set in `vercel.json`, so there is nothing to click. It keeps the app next to the Supabase database.
4. **Settings → Functions**: **Fluid compute ON**. Sync, uploads planning and file downloads set `maxDuration = 300` (5 minutes), which needs it.
5. **Firewall → Custom rule**: *If request path starts with `/d/` **or** `/r/` → **Bypass*** (skip challenges). Instagram/Meta's downloader cannot solve challenges; without this rule, posting to Instagram fails.
6. **Domains**: add the domain and set the DNS records Vercel shows. HTTPS is automatic.
7. **Crons.** They are read from `vercel.json`, so there's nothing to set up. There are two, both daily, so the free Hobby plan works:

   | Cron | Schedule (UTC) | What it does |
   |---|---|---|
   | `/api/v1/cron/cleanup` | 02:30 daily | purges old logs and expired upload reservations, then syncs every Drive (catch-up) |
   | `/api/v1/cron/watch-renew` | 03:00 daily | renews the Google push channels |

   Vercel calls them with `Authorization: Bearer <CRON_SECRET>`, so `CRON_SECRET` must be set in Vercel. The same secret lets a long scan carry on in a fresh run (see "How Drive sync works").

## Step 5. Database migrations (once, and after any schema change)

From your computer, with the **direct** (5432) URL:

```bash
# macOS/Linux/Git Bash
DATABASE_URL_DIRECT="postgres://postgres.xxxx:PASSWORD@aws-0-ap-south-1.pooler.supabase.com:5432/postgres" pnpm db:migrate

# Windows PowerShell
$env:DATABASE_URL_DIRECT="postgres://...:5432/postgres"; pnpm db:migrate
```

This applies migrations `0000` to `0006`. Running it again is safe; it only applies what is missing.

| Migration | Contents |
|---|---|
| `0000` | baseline (frozen, never edit) |
| `0001` | search + row-level security |
| `0002` | folder access |
| `0003` | cache table in Postgres (replaces Upstash) |
| `0004` | access model: owner / admin / user, teams, passwords, favorites |
| `0005` | session version (ends old sessions of an account) |
| `0006` | smart storage: Drive pool, custom folders, upload reservations |

Later schema changes need `pnpm db:generate`, which creates a new forward migration.

## Step 6. Deploy and first sign-in

1. Vercel → **Deploy** (or push to `main`).
2. The owner opens `https://<domain>` → **Continue with Google** with an address from `OWNER_EMAILS`. They are now **owner**, approved automatically, and nobody can demote, suspend or remove them.
3. **Settings → Drives → Connect Drive**, once for every company Google account. Sign in to that account in the Google window. Each Drive appears under **This PC**, and its first scan starts by itself (see below).
4. Team members sign in with Google (or create an account with email and password) and wait on "Waiting for approval". The owner, or the admin of their team, goes to **Team** → approve → add to a team → Drive access (Can see / Can edit) and/or **Folder access**.

## How Drive sync works

Open Drive keeps its index of your Drives up to date by itself. You don't need a 5-minute cron.

- **First scan:** it starts the moment you connect a Drive. A big Drive takes several minutes. If the scan runs out of time, it carries on in a fresh run on its own until it is done.
- **Live updates:** when the first scan finishes, the app opens a Google push channel for that Drive, so later changes arrive quickly.
- **Opening Open Drive:** loading the portal or a Drive's folder list syncs any Drive that was last synced more than 2 minutes ago.
- **Sync button:** at the top of the explorer. It syncs every Drive you can see, right now. This PC and Settings → Drives show "Scanning…", "Up to date" or "Sync failed".
- **Daily catch-up:** the daily cleanup job syncs every Drive, even ones nobody opened.

## Step 7. Connect EG Automation (when needed)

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

## Step 8. Go-live checklist

- [ ] `pnpm verify` passes on your machine. It runs typecheck, lint, rules, tests and the build.
- [ ] `pnpm db:migrate` ran against production (0000–0006).
- [ ] `NEXT_PUBLIC_APP_URL` is exactly the live address (no trailing slash), and the site was redeployed after setting it.
- [ ] Owner signs in with Google and lands as owner. A second Google account lands on "Waiting for approval".
- [ ] A Drive connects, shows "Scanning…", and its files and folders appear within a few minutes.
- [ ] The Sync button at the top works.
- [ ] Uploading a file works, and the upload dock keeps showing progress when you move to another page.
- [ ] Opening a photo, a PDF and a video works, and videos seek.
- [ ] Share → Copy raw link: the link opens in a private/incognito window and returns the file itself.
- [ ] Revoking that link on the **Links** page makes it stop working.
- [ ] A user with only *Can see* on a Drive can't upload, rename or delete. A folder-only user sees only their folder.
- [ ] Vercel → Crons lists the two daily jobs.
- [ ] The Firewall bypass for `/d/` and `/r/` is active.
- [ ] Vercel bandwidth alert set at 500 GB/month: file downloads stream through Vercel.

## Troubleshooting

**Files or folders don't show**
- A new Drive needs its first scan. Wait a few minutes, or press **Sync** at the top.
- If it still stays empty, open Vercel → Logs and search for `Initial scan`. An error there names the cause (often an expired or revoked Google connection, see "Drive needs reconnecting").
- Check that `CRON_SECRET` is set in Vercel and the site was redeployed after setting it. A long scan needs it to continue.

**Uploads are stuck or refused**
- Check `NEXT_PUBLIC_APP_URL`. It must match the address in the browser bar exactly: same `https`, same host, no trailing slash. If it differs, Google refuses the browser upload and you see "Google refused the upload".
- After changing any environment variable, **redeploy**. Old deployments keep old values.
- Check that the OAuth client lists your domain under Authorized JavaScript origins.

**Drive needs reconnecting**
- It shows "Sync failed" or a reconnect notice when Google no longer accepts the saved connection. Common causes: the OAuth consent screen is still in "Testing" (connections expire after 7 days), the Google account changed its password or removed access, or `ENCRYPTION_KEY` was changed.
- Fix: **Settings → Drives →** the Drive → **Reconnect** and sign in to the same Google account. Files are not lost; they stay in Google Drive.

**Sign-in or connect shows `redirect_uri_mismatch`**
- One of the four redirect URIs in step 2 is missing or has a typo. Add it in Google Cloud and try again.

## Step 9. Before or soon after launch (from the latest code review and security audit)

These are known, documented and not blocking a first launch, but should be scheduled:

**Security (medium):**
- Share links and API keys keep working after their creator loses access.
- Passwords are ignored on `/r` and `/i` links.
- A revoked `/i` image link stays in Vercel's CDN cache for up to a year. Lower `s-maxage`, or purge on revoke.

**Reliability:**
- After a Drive reconnect, files deleted meanwhile stay in the index.
- Google create/copy calls are retried after errors, which can duplicate folders.
- Delete → Undo leaves the file's share links revoked.

More detail and other known issues are in `docs/memory.md` → "Known issues and gotchas".

## Operations

- **Logs:** Vercel → Logs.
- **API key usage:** Settings → API keys → Usage.
- **Webhook failures:** Settings → Webhooks.
- **Leaked API key:** Settings → API keys → **Rotate** (the old key stops at once).
- **Kill every signed `/d` link at once:** change `DOWNLOAD_SIGNING_KEY`, then redeploy.
- **Retention** (daily cron): API request log 30 days, file events 90 days, webhook deliveries 7 days.
- **Local development:**
  1. `cp env.example .env.local`, then fill it in (use a separate Supabase dev project; set `NEXT_PUBLIC_APP_URL=http://localhost:3000`).
  2. Run `pnpm db:migrate`.
  3. Run `pnpm dev` → http://localhost:3000.
