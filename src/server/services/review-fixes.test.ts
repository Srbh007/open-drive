// @vitest-environment node
// Purpose: regression tests for the server review findings (trash/revoke, move scopes, restore, link roles, tokens, active content, sync lease).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { fileEvents, links, syncState, webhookDeliveries, webhooks } from '@/server/db/schema'

let db: TestDb
let googleState: Record<string, { trashed?: boolean; parents?: string[]; version: number }> = {}
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => { throw new Error('outside a request') } })) // deferred work (defer.ts) then runs inline
vi.mock('@/server/google/tokens', () => ({ getAccessToken: vi.fn(async () => 't') }))
// Fake Google PATCH: applies trashed/addParents and echoes the file back with a new version.
vi.mock('@/server/google/drive', () => ({
  COMMON_FIELDS: 'id',
  fetchWithToken: vi.fn(async (_drive: string, url: string, init?: RequestInit) => {
    const u = new URL(url)
    const id = decodeURIComponent(u.pathname.split('/').pop() ?? '')
    const body = init?.body ? (JSON.parse(String(init.body)) as { trashed?: boolean; name?: string }) : {}
    const prev = googleState[id] ?? { version: 1 }
    const next = { ...prev, version: prev.version + 1, ...(body.trashed !== undefined ? { trashed: body.trashed } : {}), ...(u.searchParams.get('addParents') ? { parents: [u.searchParams.get('addParents') as string] } : {}) }
    googleState[id] = next
    const base = { gImage: ['banner.jpg', 'image/jpeg', 'gReady'], gVideo: ['P-0142_ig_1.mp4', 'video/mp4', 'gReady'] }[id] ?? [id, 'image/jpeg', 'gReady']
    return Response.json({ id, name: base[0], mimeType: base[1], parents: next.parents ?? [base[2]], trashed: next.trashed ?? false, version: String(next.version) })
  }),
}))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')
vi.stubEnv('DOWNLOAD_SIGNING_KEY', 'k'.repeat(40))
vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'))

const { trashFiles, restoreFiles, moveFiles } = await import('./file-ops')
const { createShareLink, getLinkTarget } = await import('./share-links')
const { listChanges } = await import('./events')
const { createToken, verifyToken } = await import('./signed-links')
const { streamFile } = await import('@/server/google/media')
const { performIncrementalSync } = await import('@/server/sync')
const { encrypt } = await import('@/server/crypto')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
  googleState = {}
})

describe('trash and links (finding 1)', () => {
  it('trashing a file succeeds and revokes all of its public links', async () => {
    const raw = await createShareLink(s.owner, { fileId: s.image.id, kind: 'raw' })
    const view = await createShareLink(s.owner, { fileId: s.image.id, kind: 'view' })
    await expect(trashFiles(s.owner, [s.image.id])).resolves.toEqual({ ids: [s.image.id] })
    const rows = await db.select().from(links).where(eq(links.fileId, s.image.id))
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true)
    await expect(getLinkTarget(raw.slug)).rejects.toMatchObject({ status: 410 })
    await expect(getLinkTarget(view.slug)).rejects.toMatchObject({ status: 410 })
  })

  it('restore records exactly one created event (finding 7)', async () => {
    await trashFiles(s.owner, [s.image.id])
    await restoreFiles(s.owner, [s.image.id])
    const events = await db.select().from(fileEvents).orderBy(fileEvents.id)
    expect(events.map((e) => e.type)).toEqual(['deleted', 'created'])
  })
})

describe('moves seen per folder (finding 8)', () => {
  it('a move out of a subscribed tree is a delete there and a create in the new tree', async () => {
    await db.insert(webhooks).values({ url: 'https://hooks.example.com/x', secretEnc: encrypt('s'), events: ['file.created', 'file.updated', 'file.deleted'], folderId: s.ready.id })
    const readyHead = (await listChanges(s.ready, { limit: 100 })).nextCursor
    await moveFiles(s.owner, [s.image.id], s.privateFolder.id)

    expect((await listChanges(s.ready, { cursor: readyHead, limit: 100 })).changes.map((c) => c.type)).toEqual(['deleted'])
    expect((await listChanges(s.privateFolder, { cursor: readyHead, limit: 100 })).changes.map((c) => c.type)).toEqual(['created'])
    const [delivery] = await db.select().from(webhookDeliveries)
    expect((delivery.payload as { event: string }).event).toBe('file.deleted')
  })

  it('a move inside the same tree stays an update for the common ancestor', async () => {
    const head = (await listChanges(s.social, { limit: 100 })).nextCursor
    await moveFiles(s.owner, [s.image.id], s.inbox.id)
    expect((await listChanges(s.social, { cursor: head, limit: 100 })).changes.map((c) => c.type)).toEqual(['updated'])
  })
})

describe('public links need edit rights (finding 3)', () => {
  it('a person with a read-only grant cannot create public links; one with can-edit can', async () => {
    await expect(createShareLink(s.viewer, { fileId: s.image.id, kind: 'raw' })).rejects.toMatchObject({ status: 403 })
    await expect(createShareLink(s.viewer, { fileId: s.image.id, kind: 'view' })).rejects.toMatchObject({ status: 403 })
    await expect(createShareLink(s.editor, { fileId: s.image.id, kind: 'raw' })).resolves.toMatchObject({ kind: 'raw' })
  })
})

describe('signed tokens are strict (finding 12)', () => {
  it('rejects tokens with stray or swapped characters', () => {
    const token = createToken(s.video.id, new Date(Date.now() + 60_000))
    expect(verifyToken(token)).toBe(s.video.id)
    expect(() => verifyToken(token.slice(0, 10) + '!' + token.slice(10))).toThrow()
    expect(() => verifyToken(token.slice(0, 3) + '+' + token.slice(4))).toThrow()
  })
})

describe('active content never renders on our origin (finding 2)', () => {
  it('forces html/svg to download with a sandbox CSP; PDFs keep inline without sandbox', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 200, headers: { 'content-length': '1', 'content-encoding': 'gzip' } })))
    const html = await streamFile({ ...s.image, mimeType: 'text/html', name: 'x.html' }, { cacheControl: 'private, no-store' })
    expect(html.headers.get('content-disposition')).toMatch(/^attachment/)
    expect(html.headers.get('content-security-policy')).toMatch(/^sandbox; default-src 'none'/)
    expect(html.headers.get('content-length')).toBeNull() // gzip upstream: length must not be forwarded (finding 9)
    const pdf = await streamFile({ ...s.image, mimeType: 'application/pdf', name: 'x.pdf' }, { cacheControl: 'private, no-store' })
    expect(pdf.headers.get('content-disposition')).toMatch(/^inline/)
    expect(pdf.headers.get('content-security-policy')).toMatch(/^default-src 'none'/)
    vi.unstubAllGlobals()
  })
})

describe('sync lease (finding 4)', () => {
  it('skips a Drive whose sync is already running', async () => {
    await db.insert(syncState).values({ driveAccountId: s.driveA.id, pageToken: 't1', status: 'synced', lockedUntil: new Date(Date.now() + 60_000) })
    await expect(performIncrementalSync(s.driveA.id)).resolves.toBeUndefined()
    const [state] = await db.select().from(syncState).where(eq(syncState.driveAccountId, s.driveA.id))
    expect(state.pageToken).toBe('t1')
  })
})
