// @vitest-environment node
// Purpose: completeDirect releases the upload reservation of its plan using Google's file size (OD-137 phase A).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { driveAccounts, uploadReservations } from '@/server/db/schema'
import { clearUserCache } from '@/server/user-cache'

let db: TestDb
let s: Seed
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/indexer', () => ({
  fetchDriveFile: vi.fn(async () => ({ parents: ['rootA'] })),
  indexDriveFile: vi.fn(async () => s.image),
}))
vi.mock('@/server/services/share-links', async (orig) => ({
  ...(await orig<typeof import('@/server/services/share-links')>()),
  createShareLink: vi.fn(async () => ({ slug: 'slug', url: 'https://x/y', kind: 'view' })),
}))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

const { completeDirect, DirectCompleteSchema } = await import('./uploads')

beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  clearUserCache()
})

const reserveRow = (placementId: string, bytes: number) =>
  db.insert(uploadReservations).values({ placementId, driveAccountId: s.driveA.id, userId: s.editor.id, bytes, expiresAt: new Date(Date.now() + 3_600_000) })

describe('completeDirect with placementId', () => {
  it('releases the size Google reports and counts it as used', async () => {
    const placementId = crypto.randomUUID()
    await reserveRow(placementId, 441_000 + 600)
    await completeDirect(s.editor, { driveAccountId: s.driveA.id, providerFileId: 'x'.repeat(20), placementId })
    expect((await db.select().from(uploadReservations))[0].bytes).toBe(600)
    const [drive] = await db.select().from(driveAccounts).where(eq(driveAccounts.id, s.driveA.id))
    expect(drive.quotaUsed).toBe(441_000)
  })

  it('deletes the row once everything is released', async () => {
    const placementId = crypto.randomUUID()
    await reserveRow(placementId, 441_000)
    await completeDirect(s.editor, { driveAccountId: s.driveA.id, providerFileId: 'y'.repeat(20), placementId })
    expect(await db.select().from(uploadReservations)).toEqual([])
  })

  it('the schema has no size field: a size from the browser is dropped', () => {
    const parsed = DirectCompleteSchema.parse({ driveAccountId: s.driveA.id, providerFileId: 'z'.repeat(20), placementId: crypto.randomUUID(), size: 1 })
    expect('size' in parsed).toBe(false)
  })

  it('an unknown placementId never fails the upload', async () => {
    const res = await completeDirect(s.editor, { driveAccountId: s.driveA.id, providerFileId: 'w'.repeat(20), placementId: crypto.randomUUID() })
    expect(res.linkSlug).toBe('slug')
  })
})
