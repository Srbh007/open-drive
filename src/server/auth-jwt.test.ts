// @vitest-environment node
// Purpose: the jwt callback reads the user via loadUserRow and signs out on a stale session version or missing user (OD-136 C11).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { users } from '@/server/db/schema'

let db: TestDb
type Callbacks = {
  jwt: (a: { token: Record<string, unknown>; user?: { id?: string }; account?: { provider: string } }) => Promise<Record<string, unknown> | null>
  session: (a: { session: { user: Record<string, unknown> }; token: Record<string, unknown> }) => Promise<unknown>
}
let captured: { callbacks: Callbacks } | undefined
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next-auth', () => ({
  default: (cfg: { callbacks: Callbacks }) => {
    captured = cfg
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }
  },
}))
vi.mock('next-auth/providers/google', () => ({ default: () => ({ id: 'google' }) }))
vi.mock('next-auth/providers/credentials', () => ({ default: (c: { id: string }) => ({ id: c.id }) }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

await import('./auth')
const { clearUserCache } = await import('@/server/user-cache')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  clearUserCache()
})

describe('jwt callback', () => {
  it('fills status and session version from the database on sign-in', async () => {
    const token = await captured!.callbacks.jwt({ token: {}, user: { id: s.viewer.id } })
    expect(token).toMatchObject({ id: s.viewer.id, status: 'approved', sv: 0 })
  })

  it('returns null (signed out) when the user row is gone or the version moved', async () => {
    const fresh = { id: s.viewer.id, sv: 0, statusCheckedAt: 0 }
    await db.update(users).set({ sessionVersion: 1 }).where(eq(users.id, s.viewer.id))
    clearUserCache()
    expect(await captured!.callbacks.jwt({ token: { ...fresh } })).toBeNull()
    expect(await captured!.callbacks.jwt({ token: { id: '00000000-0000-4000-8000-000000000000', sv: 0, statusCheckedAt: 0 } })).toBeNull()
  })

  it('sets token.via from the provider at sign-in and keeps it on later calls', async () => {
    for (const [provider, via] of [['google', 'google'], ['password', 'password'], ['demo', 'demo']] as const) {
      const first = await captured!.callbacks.jwt({ token: {}, user: { id: s.viewer.id }, account: { provider } })
      expect(first).toMatchObject({ via })
      // Later calls carry no account: via stays, even once the status check is stale again.
      const later = await captured!.callbacks.jwt({ token: { ...first!, statusCheckedAt: 0 } })
      expect(later).toMatchObject({ via })
    }
  })

  it('sets viaAt at sign-in and does not move it on later calls', async () => {
    const before = Date.now()
    const first = await captured!.callbacks.jwt({ token: {}, user: { id: s.viewer.id }, account: { provider: 'google' } })
    const at = first!.viaAt as number
    expect(at).toBeGreaterThanOrEqual(before)
    expect(at).toBeLessThanOrEqual(Date.now())
    const later = await captured!.callbacks.jwt({ token: { ...first!, statusCheckedAt: 0 } })
    expect(later!.viaAt).toBe(at)
  })

  it('copies viaAt into session.user', async () => {
    const out = (await captured!.callbacks.session({ session: { user: {} }, token: { id: s.viewer.id, sv: 0, status: 'approved', via: 'google', viaAt: 123 } })) as { user: { viaAt?: number } }
    expect(out.user.viaAt).toBe(123)
  })

  it('leaves via unset when there is no account (never invents one)', async () => {
    const token = await captured!.callbacks.jwt({ token: { id: s.viewer.id, sv: 0, statusCheckedAt: 0 } })
    expect(token?.via).toBeUndefined()
  })

  it('copies via into session.user, and ignores an unknown value', async () => {
    const session = captured!.callbacks.session
    for (const via of ['google', 'password', 'demo']) {
      const out = await session({ session: { user: {} }, token: { id: s.viewer.id, sv: 0, status: 'approved', via } })
      expect((out as { user: { via?: string } }).user.via).toBe(via)
    }
    const bad = await session({ session: { user: {} }, token: { id: s.viewer.id, sv: 0, status: 'approved', via: 'evil' } })
    expect((bad as { user: { via?: string } }).user.via).toBeUndefined()
  })

  it('skips the lookup while the status check is fresh', async () => {
    const t = { id: s.viewer.id, sv: 0, status: 'approved', statusCheckedAt: Date.now() }
    expect(await captured!.callbacks.jwt({ token: { ...t } })).toMatchObject({ status: 'approved' })
  })
})
