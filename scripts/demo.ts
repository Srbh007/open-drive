// Purpose: run Open Drive locally without any accounts — a real Postgres on this PC, migrated and filled with
// demo Drives, folders, files, people, grants and links. Development only; production uses Supabase.
// Usage: pnpm demo   → builds once, serves http://localhost:3000; sign in with the "Demo sign-in" buttons.
import os from 'node:os'
import path from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import EmbeddedPostgres from 'embedded-postgres'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import * as schema from '../src/server/db/schema'

const PORT = Number(process.env.DEMO_DB_PORT ?? 5434)
const APP_PORT = Number(process.env.DEMO_APP_PORT ?? 3000)
const ROOT = path.resolve(__dirname, '..')
const NEXT_BIN = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next')
// Outside the repo and without spaces: Postgres' initdb on Windows fails in paths like "open drive".
const DATA_DIR = process.env.DEMO_DB_DIR ?? path.join(os.homedir(), '.opendrive-demo-db')
const OWNER_EMAILS = process.env.OWNER_EMAILS ?? 'sharmasaurabh2604@gmail.com,saurabh.electroglobal@gmail.com'
const [OWNER_EMAIL] = OWNER_EMAILS.split(',')
const FOLDER = 'application/vnd.google-apps.folder'

type Db = ReturnType<typeof drizzle<typeof schema>>

async function seed(db: Db) {
  const [owner, editor, ravi, , admin] = await db
    .insert(schema.users)
    .values([
      { googleSub: 'demo-owner', email: OWNER_EMAIL, name: 'Saurabh Sharma', status: 'approved', role: 'owner' },
      { googleSub: 'demo-editor', email: 'editor.demo@example.com', name: 'Priya (Editor)', status: 'approved', role: 'user' },
      { googleSub: 'demo-folder', email: 'ravi.freelancer@example.com', name: 'Ravi (Folder access)', status: 'approved', role: 'user' },
      { googleSub: 'demo-pending', email: 'new.member@example.com', name: 'New Member', status: 'pending', role: 'user' },
      { googleSub: 'demo-admin', email: 'admin.demo@example.com', name: 'Anita (Team admin)', status: 'approved', role: 'admin' },
    ])
    .returning()

  const drives = await db
    .insert(schema.driveAccounts)
    .values([
      { googleSub: 'demo-d1', email: 'marketing@electroglobal.in', label: 'Marketing', createdBy: editor.id, color: 'drive-1', rootFolderId: 'root1', refreshTokenEnc: 'demo', quotaUsed: 182e9, quotaTotal: 2e12, lastSyncedAt: new Date() },
      { googleSub: 'demo-d2', email: 'products@electroglobal.in', label: 'Product Images', color: 'drive-6', rootFolderId: 'root2', refreshTokenEnc: 'demo', quotaUsed: 13.4e9, quotaTotal: 15e9, lastSyncedAt: new Date() },
      { googleSub: 'demo-d3', email: 'accounts@electroglobal.in', label: 'Accounts', color: 'drive-3', rootFolderId: 'root3', refreshTokenEnc: 'demo', quotaUsed: 4.1e9, quotaTotal: 15e9, lastSyncedAt: new Date() },
    ])
    .returning()
  for (const d of drives) await db.insert(schema.syncState).values({ driveAccountId: d.id, status: 'synced', pageToken: 'demo' })
  const [mkt, prod, acc] = drives

  let n = 0
  const day = (k: number) => new Date(Date.now() - k * 86_400_000)
  const row = (driveId: string, parent: string, name: string, mimeType: string, size = 0, extra: Partial<typeof schema.files.$inferInsert> = {}) => ({
    driveAccountId: driveId, providerFileId: `demo${++n}`, parentProviderId: parent, name, mimeType, isFolder: mimeType === FOLDER, size, modifiedAt: day(n % 20), createdAt: day(n % 20 + 1), version: '1', ...extra,
  })
  const insert = async (values: (typeof schema.files.$inferInsert)[]) => db.insert(schema.files).values(values).returning()

  // Marketing: Social Content tree (EG Automation), Brand Assets, loose files like the owner's Documents screenshot.
  const [social, brand, backup] = await insert([row(mkt.id, 'root1', 'Social Content', FOLDER), row(mkt.id, 'root1', 'Brand Assets', FOLDER), row(mkt.id, 'root1', 'Backup', FOLDER)])
  const [inbox, ready, published, ai] = await insert(['Inbox', 'Ready', 'Published', 'AI Generated'].map((name) => row(mkt.id, social.providerFileId, name, FOLDER)))
  const looseFiles = await insert([
    row(mkt.id, 'root1', 'egpt.zip', 'application/zip', 441_000),
    row(mkt.id, 'root1', 'company share holding declaration.pdf', 'application/pdf', 588_000),
    row(mkt.id, 'root1', 'Q4 campaign plan', 'application/vnd.google-apps.spreadsheet'),
    row(mkt.id, 'root1', 'pricing.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 52_000),
    row(mkt.id, 'root1', 'contract.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 88_000),
    row(mkt.id, 'root1', 'leads.csv', 'text/csv', 14_200),
    row(mkt.id, 'root1', 'brand jingle.mp3', 'audio/mpeg', 4_800_000),
    row(mkt.id, 'root1', 'mommantum-main.zip', 'application/zip', 300_000_000),
  ])
  const readyFiles = await insert([
    row(mkt.id, ready.providerFileId, 'P-0142_ig_1.mp4', 'video/mp4', 86_822_912, { width: 1080, height: 1920, durationMs: 31_500, postId: 'P-0142', checksumSha256: 'ab'.repeat(32) }),
    row(mkt.id, ready.providerFileId, 'P-0142_ig_2.jpg', 'image/jpeg', 412_000, { width: 1080, height: 1350, postId: 'P-0142' }),
    row(mkt.id, ready.providerFileId, 'P-0143_yt_1.mp4', 'video/mp4', 248_000_000, { width: 1920, height: 1080, durationMs: 412_000, postId: 'P-0143' }),
    row(mkt.id, ready.providerFileId, 'banner.png', 'image/png', 1_200_000, { width: 1200, height: 628 }),
  ])
  await insert([
    row(mkt.id, inbox.providerFileId, 'raw shoot 01.mov', 'video/quicktime', 1_400_000_000),
    row(mkt.id, published.providerFileId, 'P-0101_ig_1.jpg', 'image/jpeg', 380_000, { postId: 'P-0101' }),
    row(mkt.id, ai.providerFileId, 'thumbnail P-0143.png', 'image/png', 210_000),
    row(mkt.id, brand.providerFileId, 'logo.svg', 'image/svg+xml', 8_000),
    row(mkt.id, brand.providerFileId, 'brand guide.pdf', 'application/pdf', 6_400_000),
    row(mkt.id, backup.providerFileId, 'site backup 2026-10.zip', 'application/zip', 900_000_000),
  ])
  // Product Images: listing photos.
  const [listings] = await insert([row(prod.id, 'root2', 'Amazon listings', FOLDER)])
  await insert(Array.from({ length: 24 }, (_, i) => row(prod.id, listings.providerFileId, `SKU-${1000 + i}.jpg`, 'image/jpeg', 300_000 + i * 1000, { width: 2000, height: 2000 })))
  // Accounts: private finance files (the folder-only demo user must never see these).
  await insert([row(acc.id, 'root3', 'salaries 2026.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 92_000), row(acc.id, 'root3', 'GST returns', FOLDER)])

  // Access: Priya edits Marketing and views Product Images; Ravi only gets Social Content › Ready (can edit).
  await db.insert(schema.userDriveAccess).values([
    { userId: editor.id, driveAccountId: mkt.id, canEdit: true },
    { userId: editor.id, driveAccountId: prod.id, canEdit: false },
  ])
  await db.insert(schema.userFolderAccess).values({ userId: ravi.id, folderId: ready.id, canEdit: true, grantedBy: owner.id })
  await db.insert(schema.annotations).values({ fileId: readyFiles[1].id, caption: 'Diwali offer post', tags: ['diwali', 'instagram'] })
  await db.insert(schema.userFavorites).values({ userId: owner.id, fileId: readyFiles[1].id })
  // Team: Anita leads Marketing team with Priya, so Anita sees and edits the Drive Priya connected.
  const [team] = await db.insert(schema.teams).values({ name: 'Marketing team', adminId: admin.id }).returning()
  await db.insert(schema.teamMembers).values({ teamId: team.id, userId: editor.id, addedBy: owner.id })

  // Links: one public raw link per kind so the Links page and URLs can be seen.
  await db.insert(schema.links).values([
    { slug: 'DemoRawBanner00000001', kind: 'raw', fileId: readyFiles[3].id, createdBy: owner.id },
    { slug: 'DemoRawCsvFile0000001', kind: 'raw', fileId: looseFiles[5].id, createdBy: owner.id },
    { slug: 'DemoViewPdf0000000001', kind: 'view', fileId: looseFiles[1].id, createdBy: owner.id },
    { slug: 'DemoImageJpg000000001', kind: 'image', fileId: readyFiles[1].id, createdBy: owner.id },
  ])
}

/** Local-only settings (dummy secrets, demo sign-in on localhost). Never a production config. */
function demoEnv(url: string): Record<string, string> {
  return {
    SKIP_ENV_VALIDATION: '1',
    DEMO_LOGIN: '1',
    DATABASE_URL: url,
    NEXT_PUBLIC_APP_URL: `http://localhost:${APP_PORT}`,
    OWNER_EMAILS,
    AUTH_SECRET: 'local-demo-only-auth-secret-0000000000000',
    AUTH_TRUST_HOST: 'true',
    AUTH_GOOGLE_ID: 'not-configured',
    AUTH_GOOGLE_SECRET: 'not-configured',
    ENCRYPTION_KEY: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    API_KEY_PEPPER: 'local-demo-pepper-000000000000000000000000',
    DOWNLOAD_SIGNING_KEY: 'local-demo-signing-key-00000000000000000000',
    CRON_SECRET: 'local-demo-cron-secret',
  }
}

/** Same settings as a file, for developers who prefer `pnpm dev` (hot reload, slower first page loads). */
function writeDevEnv(url: string): void {
  const file = path.resolve(ROOT, '.env.development.local')
  if (existsSync(file)) return
  const lines = Object.entries(demoEnv(url)).map(([k, v]) => `${k}=${v}`)
  writeFileSync(file, `# Written by pnpm demo for local preview only. Not a production config.\n${lines.join('\n')}\n`)
}

function run(args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NEXT_BIN, ...args], { cwd: ROOT, env, stdio: 'inherit' })
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`next ${args[0]} exited with ${code}`))))
  })
}

async function main() {
  const fresh = !existsSync(path.join(DATA_DIR, 'PG_VERSION'))
  const pg = new EmbeddedPostgres({ databaseDir: DATA_DIR, user: 'postgres', password: 'postgres', port: PORT, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'] })
  if (fresh) await pg.initialise()
  await pg.start()
  if (fresh) await pg.createDatabase('opendrive')

  const url = `postgres://postgres:postgres@127.0.0.1:${PORT}/opendrive`
  const client = postgres(url, { max: 1 })
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: path.resolve(__dirname, '../drizzle') })
  const [{ count }] = await client<{ count: number }[]>`select count(*)::int as count from users`
  if (count === 0) await seed(db)
  await client.end()

  writeDevEnv(url)
  console.log(`Demo database running: ${url}`)

  // Production build + server: development mode compiles each page on first visit (8–10 s) and is not
  // what the live site feels like. The demo build is tagged so a normal `pnpm build` triggers a rebuild here.
  const env = { ...process.env, ...demoEnv(url), NODE_ENV: 'production' } as NodeJS.ProcessEnv // demo values override the shell
  const marker = path.join(ROOT, '.next', 'DEMO_BUILD')
  if (!existsSync(marker) || process.argv.includes('--rebuild')) {
    console.log('Building the app in production mode (first run only, about a minute)…')
    await run(['build', '--no-lint'], env) // lint runs in CI; outside pnpm its plugins don't resolve
    writeFileSync(marker, new Date().toISOString())
  }
  const server = spawn(process.execPath, [NEXT_BIN, 'start', '-p', String(APP_PORT), '-H', '127.0.0.1'], { cwd: ROOT, env, stdio: 'inherit' })
  console.log(`\nOpen http://localhost:${APP_PORT} and use the "Demo sign-in" buttons. Press Ctrl+C to stop.\n`)

  const stop = async () => {
    server.kill()
    await pg.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}

void main().catch((err) => {
  console.error(err)
  process.exit(1)
})
