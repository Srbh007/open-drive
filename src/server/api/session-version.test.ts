// @vitest-environment node
// Purpose: a session whose sv is behind users.session_version is refused with 401 (password change / Google link).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { users } from '@/server/db/schema'

let db: TestDb
let sv = 0
let userId = ''
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('@/server/auth', () => ({ auth: vi.fn(async () => ({ user: { id: userId, sv } })) }))

const meRoute = await import('@/app/api/v1/me/route')
const { clearUserCache } = await import('@/server/user-cache')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  userId = s.viewer.id
  sv = 0
  clearUserCache()
})

const call = () => meRoute.GET(new Request('https://drive.example.com/api/v1/me'), { params: Promise.resolve({}) })

describe('session version', () => {
  it('accepts a session that matches the stored version', async () => {
    expect((await call()).status).toBe(200)
  })

  it('returns 401 when the session is older than users.session_version', async () => {
    await db.update(users).set({ sessionVersion: 1 }).where(eq(users.id, s.viewer.id))
    clearUserCache()
    expect((await call()).status).toBe(401)
    sv = 1
    expect((await call()).status).toBe(200)
  })
})
