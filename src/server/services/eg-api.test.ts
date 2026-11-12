// @vitest-environment node
// Purpose: EG Automation read API, signed links, public raw links, indexer events and webhooks on real Postgres.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { fileEvents, links, webhookDeliveries, webhooks } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')
vi.stubEnv('DOWNLOAD_SIGNING_KEY', 'k'.repeat(40))
vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'))

const { listFolderFiles, toApiFiles, toApiFolder, FolderFilesQuerySchema } = await import('./api-files')
const { createToken, verifyToken, createSignedLink } = await import('./signed-links')
const { createShareLink, getLinkTarget, revokeShareLink, urlFileName } = await import('./share-links')
const { parsePostId, parseGoogleFile, upsertIndexRows, removeIndexRows } = await import('@/server/indexer')
const { listChanges } = await import('./events')
const { encrypt } = await import('@/server/crypto')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
})

const q = (raw: Record<string, string> = {}) => FolderFilesQuerySchema.parse(raw)

describe('read API (acceptance test 1)', () => {
  it('returns the File object with media metadata, newest first', async () => {
    const { rows, meta } = await listFolderFiles(s.ready, q())
    expect(meta).toEqual({ page: 1, limit: 50, total: 2 })
    expect(rows.map((r) => r.name)).toEqual(['P-0142_ig_1.mp4', 'banner.jpg'])
    expect(rows[0]).toMatchObject({
      id: s.video.id, path: '/Social Content/Ready', mimeType: 'video/mp4', sizeBytes: 86_822_912, checksum: 'ab'.repeat(32), checksumAlgorithm: 'sha256',
      width: 1080, height: 1920, durationSeconds: 31.5, postId: 'P-0142', folderId: s.ready.id, thumbnailUrl: `/api/v1/files/${s.video.id}/thumbnail`,
    })
  })

  it('filters by recursive, type and modifiedSince, and pages', async () => {
    expect((await listFolderFiles(s.ready, q({ recursive: 'true' }))).rows.map((r) => r.name)).toEqual(['reel.mov', 'P-0142_ig_1.mp4', 'banner.jpg'])
    expect((await listFolderFiles(s.ready, q({ type: 'image' }))).rows.map((r) => r.name)).toEqual(['banner.jpg'])
    expect((await listFolderFiles(s.ready, q({ type: 'video/' }))).rows.map((r) => r.name)).toEqual(['P-0142_ig_1.mp4'])
    expect((await listFolderFiles(s.ready, q({ modifiedSince: '2026-11-05T00:00:00Z' }))).rows.map((r) => r.name)).toEqual(['P-0142_ig_1.mp4'])
    const page2 = await listFolderFiles(s.ready, q({ recursive: 'true', limit: '2', page: '2' }))
    expect(page2.rows.map((r) => r.name)).toEqual(['banner.jpg'])
    expect(page2.meta.total).toBe(3)
    expect(() => q({ limit: '101' })).toThrow()
  })

  it('describes a folder with its full path', async () => {
    expect(await toApiFolder(s.reels)).toMatchObject({ id: s.reels.id, name: 'Reels', path: '/Social Content/Ready/Reels' })
  })

  it('falls back to md5 and to a postId tag', async () => {
    const [file] = await toApiFiles([{ ...s.image, checksumMd5: 'ff'.repeat(16) }])
    expect(file).toMatchObject({ checksum: 'ff'.repeat(16), checksumAlgorithm: 'md5', postId: null })
  })
})

describe('signed raw links (acceptance test 3)', () => {
  it('round-trips and rejects tampering or expiry', () => {
    const exp = new Date(Date.now() + 3_600_000)
    const token = createToken(s.video.id, exp)
    expect(verifyToken(token)).toBe(s.video.id)
    const flipped = token.slice(0, 5) + (token[5] === 'A' ? 'B' : 'A') + token.slice(6)
    expect(() => verifyToken(flipped)).toThrow(/invalid or has expired/)
    expect(() => verifyToken(token, exp.getTime() + 1)).toThrow()
    expect(() => verifyToken('garbage')).toThrow()
  })

  it('builds a URL ending in the real file name and refuses folders and Google Docs', () => {
    const link = createSignedLink(s.video, 3600)
    expect(link.url).toMatch(/^https:\/\/drive\.example\.com\/d\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/P-0142_ig_1\.mp4$/)
    expect(() => createSignedLink(s.ready, 3600)).toThrow()
    expect(() => createSignedLink(s.sheet, 3600)).toThrow(/Google Docs/)
  })
})

describe('public raw links (/r, prd F23)', () => {
  it('creates one link per file, ending with the extension, and revoke makes it 410', async () => {
    const first = await createShareLink(s.editor, { fileId: s.image.id, kind: 'raw' })
    expect(first.url).toMatch(/^https:\/\/drive\.example\.com\/r\/[A-Za-z0-9_-]{21}\/banner\.jpg$/)
    const again = await createShareLink(s.editor, { fileId: s.image.id, kind: 'raw' })
    expect(again.slug).toBe(first.slug)
    expect((await getLinkTarget(first.slug)).file.id).toBe(s.image.id)
    await revokeShareLink(s.editor, first.slug)
    await expect(getLinkTarget(first.slug)).rejects.toMatchObject({ status: 410 })
    expect((await createShareLink(s.editor, { fileId: s.image.id, kind: 'raw' })).slug).not.toBe(first.slug)
  })

  it('exports Google Sheets as .xlsx and refuses folders', async () => {
    expect(urlFileName(s.sheet)).toBe('Plan.xlsx')
    await expect(createShareLink(s.owner, { fileId: s.ready.id, kind: 'raw' })).rejects.toMatchObject({ status: 422 })
  })

  it('never lets a user link a file outside their Drives', async () => {
    await expect(createShareLink(s.editor, { fileId: s.financeFile.id, kind: 'raw' })).rejects.toMatchObject({ status: 403 })
  })

  it('keeps a password set earlier when Copy link is clicked again', async () => {
    const first = await createShareLink(s.editor, { fileId: s.image.id, kind: 'view', password: 'longpassword' })
    await createShareLink(s.editor, { fileId: s.image.id, kind: 'view' })
    const [row] = await db.select().from(links).where(eq(links.slug, first.slug))
    expect(row.passwordHash).not.toBeNull()
  })
})

describe('indexer, events and webhooks', () => {
  it('parses Google metadata including checksums, video size and postId', () => {
    expect(parsePostId('P-0142_ig_1.mp4')).toBe('P-0142')
    expect(parsePostId('holiday.mp4')).toBeNull()
    const row = parseGoogleFile(
      { id: 'g1', name: 'P-7_yt_2.mp4', mimeType: 'video/mp4', size: '10', parents: ['gReady'], sha256Checksum: 'aa', md5Checksum: 'bb', createdTime: '2026-11-01T00:00:00Z', videoMediaMetadata: { width: 1920, height: 1080, durationMillis: '4000' } },
      s.driveA.id,
    )
    expect(row).toMatchObject({ size: 10, width: 1920, height: 1080, durationMs: 4000, checksumSha256: 'aa', checksumMd5: 'bb', postId: 'P-7' })
  })

  it('records created/updated/deleted events and a matching webhook delivery', async () => {
    await db.insert(webhooks).values({ url: 'https://hooks.example.com/od', secretEnc: encrypt('whsec'), events: ['file.created', 'file.deleted'], folderId: s.social.id })
    const base = { id: 'gNew', name: 'P-9_ig_1.jpg', mimeType: 'image/jpeg', size: '5', parents: ['gReady'], version: '1' }
    await upsertIndexRows([parseGoogleFile(base, s.driveA.id)])
    await upsertIndexRows([parseGoogleFile(base, s.driveA.id)]) // same version: no event
    await upsertIndexRows([parseGoogleFile({ ...base, version: '2', name: 'P-9_ig_2.jpg' }, s.driveA.id)])
    await removeIndexRows(s.driveA.id, ['gNew'])

    const events = await db.select().from(fileEvents).orderBy(fileEvents.id)
    expect(events.map((e) => e.type)).toEqual(['created', 'updated', 'deleted'])
    const deliveries = await db.select().from(webhookDeliveries)
    expect(deliveries.map((d) => (d.payload as { event: string }).event).sort()).toEqual(['file.created', 'file.deleted'])
    expect((deliveries[0].payload as { data: { path: string } }).data.path).toBe('/Social Content/Ready')
  })

  it('does not record events during the silent first scan', async () => {
    await upsertIndexRows([parseGoogleFile({ id: 'gOld', name: 'old.jpg', mimeType: 'image/jpeg', parents: ['gReady'] }, s.driveA.id)], { silent: true })
    expect(await db.select().from(fileEvents)).toHaveLength(0)
  })

  it('serves the changes feed per folder tree with a cursor', async () => {
    const head = await listChanges(s.ready, { limit: 100 })
    expect(head.changes).toEqual([])
    await upsertIndexRows([parseGoogleFile({ id: 'gA', name: 'a.jpg', mimeType: 'image/jpeg', parents: ['gReels'], version: '1' }, s.driveA.id)])
    await upsertIndexRows([parseGoogleFile({ id: 'gB', name: 'b.jpg', mimeType: 'image/jpeg', parents: ['gPrivate'], version: '1' }, s.driveA.id)])
    const page = await listChanges(s.ready, { cursor: head.nextCursor, limit: 100 })
    expect(page.changes.map((c) => [c.type, c.file.name])).toEqual([['created', 'a.jpg']])
    expect((await listChanges(s.ready, { cursor: page.nextCursor, limit: 100 })).changes).toEqual([])
  })
})
