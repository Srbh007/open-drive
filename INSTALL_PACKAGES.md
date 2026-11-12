# Open Drive: package install guide

This zip contains the source code only. `node_modules`, build output (`.next`) and secret files (`.env.local`) were left out on purpose. Install the packages as described here, then follow `SETUP_GUIDE.md` to go live.

## 1. What you need on the computer

| Tool | Version | How to check | Where to get it |
|---|---|---|---|
| Node.js | **22.15 or newer** (22.x LTS recommended). 22.14 and older fail the test runner. | `node -v` | https://nodejs.org |
| pnpm | **10.18.3** (pinned in `package.json` → `packageManager`) | `pnpm -v` | comes with Node through Corepack (step 2) |
| Git | any recent | `git --version` | https://git-scm.com |

## 2. Turn on pnpm

pnpm ships with Node through Corepack; there's nothing to download separately:

```bash
corepack enable
corepack prepare pnpm@10.18.3 --activate
pnpm -v        # should print 10.18.3
```

If `corepack enable` fails on Windows with a permissions error, run the terminal as Administrator once, or use `npm install -g pnpm@10.18.3`.

## 3. Install the project's packages

From the `open-drive` folder:

```bash
pnpm install
```

- This reads `package.json` and `pnpm-lock.yaml`, so you get exactly the versions that were tested. Use **pnpm**, not npm or yarn, or the lock file is ignored.
- pnpm may print "Ignored build scripts" for a few packages (e.g. esbuild, embedded-postgres). If something later complains that a binary is missing, run `pnpm approve-builds`, select those packages, then run `pnpm install` again.
- A clean install takes 1–3 minutes and uses about 1 GB on disk.

## 4. Check the install

```bash
pnpm typecheck      # TypeScript, should print nothing
pnpm lint           # ESLint, should print nothing
pnpm check:rules    # project rules → "Rule check passed"
pnpm test           # 191 tests, uses an in-memory Postgres, no accounts needed
pnpm build          # production build
```

`pnpm verify` runs all five in one go; CI (`.github/workflows/ci.yml`) runs the same checks.

## 5. Optional: see it running before any setup

```bash
pnpm demo
```

This starts a temporary Postgres on the computer with sample Drives, files and people, builds the app and serves http://localhost:3000 with **Demo sign-in** buttons (Owner, Editor, Folder access only, New member). It needs no Google, Supabase or Vercel accounts. File previews need a real Google Drive, so in the demo they show icons. `pnpm demo --rebuild` rebuilds after code changes; delete `~/.opendrive-demo-db` to reset the data.

## 6. Main packages (for reference; `pnpm install` installs all of them)

| Area | Packages |
|---|---|
| Framework | next 15.5, react 19, typescript |
| Sign-in | next-auth 5 (Auth.js, Google) |
| Database | drizzle-orm, drizzle-kit (migrations), postgres (postgres-js) |
| Cache / rate limits | @upstash/redis, @upstash/ratelimit |
| UI | tailwindcss 4, @base-ui/react, Radix (dialog, menus, tabs), lucide-react, sonner, next-themes |
| Data in the browser | @tanstack/react-query, @tanstack/react-virtual, zustand |
| Viewers | pdfjs-dist (PDF), docx-preview (Word), xlsx / SheetJS (Excel), shiki (code) |
| Validation | zod |
| Testing | vitest, @electric-sql/pglite, @testing-library/react, @playwright/test, jsdom |
| Local demo | embedded-postgres, tsx |

The exact versions are in `package.json` and `pnpm-lock.yaml`.

## 7. Common problems

| Problem | Fix |
|---|---|
| `pnpm: command not found` | Run step 2 again, then open a new terminal |
| Tests fail with zlib/undici errors | Node is older than 22.15; upgrade it |
| `ESLint couldn't find the plugin …` | You ran eslint through npx or npm; use `pnpm lint` |
| `pnpm demo` fails while creating the database on Windows | Make sure nothing else uses port 5434, then delete `%USERPROFILE%\.opendrive-demo-db` and try again |
| Port 3000 busy | Stop the other app, or use `pnpm start -p 3001` after `pnpm build` |
