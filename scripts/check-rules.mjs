// Purpose: CI check for company rules a linter cannot see (rules.md "How each rule is checked": 3, 4, 9, 13).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'src')
const MAX_LINES = 400
const problems = []

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/')
const files = walk(SRC).filter((f) => /\.(ts|tsx|css)$/.test(f))

for (const file of files) {
  const r = rel(file)
  const text = readFileSync(file, 'utf8')
  const isTest = /\.test\.tsx?$/.test(r) || r.startsWith('src/test/')
  const lines = text.split('\n').length

  if (!isTest && !r.startsWith('src/components/ui/') && lines > MAX_LINES) problems.push(`${r}: ${lines} lines (max ${MAX_LINES})`)
  if (!isTest && r !== 'src/server/log.ts' && /console\.(log|debug|info)\(/.test(text)) problems.push(`${r}: console.log outside src/server/log.ts`)
  if (!isTest && r !== 'src/env.ts' && /process\.env\.(?!NODE_ENV|NEXT_PUBLIC_)/.test(text)) problems.push(`${r}: process.env outside src/env.ts`)
  // schema.ts is also loaded by drizzle-kit outside Next, where 'server-only' would throw.
  if (r.startsWith('src/server/') && r !== 'src/server/db/schema.ts' && !isTest && /\.ts$/.test(r) && !text.includes("import 'server-only'")) problems.push(`${r}: missing import 'server-only'`)
  const isClientSide = r.startsWith('src/components/') || r.startsWith('src/lib/') || (r.startsWith('src/app/') && r.endsWith('.tsx'))
  if (isClientSide && !isTest && r !== 'src/lib/api-routes.ts' && /['"`]\/api\//.test(text)) problems.push(`${r}: literal /api/ URL (use src/lib/api-routes.ts)`)
  const tokenFiles = ['src/styles/tokens.css', 'src/app/globals.css']
  if (!tokenFiles.includes(r) && !isTest && /\.(tsx|css)$/.test(r) && /#[0-9a-fA-F]{3,8}\b(?![-\w])/.test(text.replace(/&#\d+;/g, ''))) problems.push(`${r}: raw hex colour (use tokens)`)
  if (isClientSide && /from ['"]@\/server\//.test(text) && !text.startsWith("import 'server-only'") && text.includes("'use client'")) problems.push(`${r}: client component imports src/server`)
}

if (problems.length > 0) {
  console.error(`Rule check failed (${problems.length}):\n` + problems.map((p) => `  - ${p}`).join('\n'))
  process.exit(1)
}
console.log(`Rule check passed (${files.length} files)`)
