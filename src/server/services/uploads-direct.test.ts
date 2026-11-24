// @vitest-environment node
// Purpose: completeDirect refuses a caller with no write right in the Drive before any Google call (OD-136 B7).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { clearUserCache } from '@/server/user-cache'

let db: TestDb
const fetchDriveFile = vi.fn()
const fetchMock = vi.fn()
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/server/indexer', () => ({ fetchDriveFile: (...a: unknown[]) => fetchDriveFile(...a), indexDriveFile: vi.fn() }))
vi.mock('@/server/google/tokens', () => ({ getAccessToken: vi.fn(async () => 'tok') }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

const { completeDirect } = await import('./uploads')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  clearUserCache()
  fetchDriveFile.mockReset()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

describe('completeDirect', () => {
  it('403 and no Google call for a read-only user', async () => {
    await expect(completeDirect(s.viewer, { driveAccountId: s.driveA.id, providerFileId: 'x'.repeat(20) })).rejects.toMatchObject({ status: 403 })
    expect(fetchDriveFile).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('403 and no Google call for a user with no access to the Drive at all', async () => {
    await expect(completeDirect(s.editor, { driveAccountId: s.driveB.id, providerFileId: 'x'.repeat(20) })).rejects.toMatchObject({ status: 403 })
    expect(fetchDriveFile).not.toHaveBeenCalled()
  })
})
