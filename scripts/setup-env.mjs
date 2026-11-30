// Purpose: create .env.local with every generated secret filled in; only account values (Supabase, Google) stay blank.
// Usage: node scripts/setup-env.mjs [--force]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const target = path.join(ROOT, '.env.local')
if (existsSync(target) && !process.argv.includes('--force')) {
  console.error('.env.local already exists. Re-run with --force to overwrite it (existing secrets would be replaced).')
  process.exit(1)
}

const generated = {
  AUTH_SECRET: randomBytes(32).toString('base64'),
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  CRON_SECRET: randomBytes(32).toString('hex'),
  API_KEY_PEPPER: randomBytes(32).toString('hex'),
  DOWNLOAD_SIGNING_KEY: randomBytes(32).toString('hex'),
}

// The committed template is env.example (the repo ignores .env*); fall back to an old local .env.example.
const templatePath = existsSync(path.join(ROOT, 'env.example')) ? path.join(ROOT, 'env.example') : path.join(ROOT, '.env.example')
const template = readFileSync(templatePath, 'utf8')
const lines = template.split('\n').map((line) => {
  const match = /^([A-Z0-9_]+)=(.*)$/.exec(line)
  if (!match) return line
  const [, key, value] = match
  return key in generated ? `${key}=${generated[key]}` : `${key}=${value}`
})
writeFileSync(target, lines.join('\n'), { mode: 0o600 })

const missing = lines.filter((l) => /^[A-Z0-9_]+=$/.test(l)).map((l) => l.slice(0, -1))
console.log('Wrote .env.local with generated secrets.')
console.log('Still to fill in from your accounts (see README §1):\n  ' + missing.join('\n  '))
console.log('Copy the same values into Vercel → Settings → Environment Variables (Production and Preview).')
