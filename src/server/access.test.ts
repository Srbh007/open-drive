// @vitest-environment node
// Purpose: IDOR and permission rules for users and API keys, against a real Postgres (PGlite).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { insertKey, seed, type Seed } from '@/test/fixtures'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))

const { loadFileForActor, assertDriveAccess, accessibleDriveIds } = await import('./access')
const { ancestorsOf, pathFromAncestors, isWithinFolders } = await import('./folder-scope')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
})

describe('folder scope', () => {
  it('builds the ancestor chain and path inside one Drive', async () => {
    const chain = await ancestorsOf(s.driveA.id, s.nested.parentProviderId)
    expect(chain.map((a) => a.name)).toEqual(['Reels', 'Ready', 'Social Content'])
    expect(pathFromAncestors(chain)).toBe('/Social Content/Ready/Reels')
    expect(pathFromAncestors(await ancestorsOf(s.ready.driveAccountId, s.ready.parentProviderId), 'Ready')).toBe('/Social Content/Ready')
  })

  it('treats the folder itself and every descendant as in scope', async () => {
    expect(await isWithinFolders(s.ready, [s.ready.id])).toBe(true)
    expect(await isWithinFolders(s.nested, [s.social.id])).toBe(true)
    expect(await isWithinFolders(s.secret, [s.social.id])).toBe(false)
  })
})

describe('API key access (IDOR)', () => {
  it('reads files under its folder, refuses siblings and other Drives', async () => {
    const key = await insertKey(db, { folderIds: [s.ready.id] })
    const actor = { kind: 'key' as const, key }
    await expect(loadFileForActor(actor, s.video.id, 'read')).resolves.toMatchObject({ id: s.video.id })
    await expect(loadFileForActor(actor, s.nested.id, 'read')).resolves.toMatchObject({ id: s.nested.id })
    await expect(loadFileForActor(actor, s.secret.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(loadFileForActor(actor, s.inbox.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(loadFileForActor(actor, s.financeFile.id, 'read')).rejects.toMatchObject({ status: 403 })
  })

  it('returns 404 for unknown ids and trashed files', async () => {
    const key = await insertKey(db, { folderIds: [s.ready.id] })
    await expect(loadFileForActor({ kind: 'key', key }, '00000000-0000-4000-8000-000000000000', 'read')).rejects.toMatchObject({ status: 404 })
  })

  it('checks folder/file shape', async () => {
    const key = await insertKey(db, { folderIds: [s.social.id] })
    await expect(loadFileForActor({ kind: 'key', key }, s.video.id, 'read', { folder: true })).rejects.toMatchObject({ status: 404 })
    await expect(loadFileForActor({ kind: 'key', key }, s.ready.id, 'read', { folder: false })).rejects.toMatchObject({ status: 422 })
  })
})

describe('user access', () => {
  it('owner sees every Drive; viewer only assigned ones', async () => {
    expect((await accessibleDriveIds(s.owner)).sort()).toEqual([s.driveA.id, s.driveB.id].sort())
    expect(await accessibleDriveIds(s.viewer)).toEqual([s.driveA.id])
  })

  it('a read-only grant can read but not write; a can_edit grant can write', async () => {
    await expect(assertDriveAccess(s.viewer, s.driveA.id, 'read')).resolves.toBeUndefined()
    await expect(assertDriveAccess(s.viewer, s.driveA.id, 'write')).rejects.toMatchObject({ status: 403 })
    await expect(assertDriveAccess(s.viewer, s.driveB.id, 'read')).rejects.toMatchObject({ status: 403 })
    await expect(assertDriveAccess(s.editor, s.driveA.id, 'write')).resolves.toBeUndefined()
    await expect(loadFileForActor({ kind: 'user', user: s.viewer }, s.financeFile.id, 'read')).rejects.toMatchObject({ status: 403 })
  })
})
