// @vitest-environment node
// Purpose: prd F25 bulk links, F26 appearance validation/CSS, F27 per-request memo, and owner protection (arch §6a).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestDb, lazyDb, type TestDb } from '@/test/db'
import { seed, type Seed } from '@/test/fixtures'
import { users } from '@/server/db/schema'

let db: TestDb
vi.mock('@/server/db', () => ({ db: lazyDb(() => db) }))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: () => undefined }))
vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://drive.example.com')

const { createShareLinksBulk } = await import('./share-links')
const { setFolderAccess, updateUser } = await import('./users')
const { AppearanceSchema, DEFAULT_APPEARANCE, assertReadable, themeCss, saveAppearance, getAppearance } = await import('./appearance')
const { withRequestCache, requestMemo } = await import('@/server/request-cache')
const { contrast, onColor } = await import('@/lib/color')

let s: Seed
beforeEach(async () => {
  db = await createTestDb()
  s = await seed(db)
})

describe('bulk links (F25)', () => {
  it('returns one link per shareable file and explains every skip', async () => {
    const result = await createShareLinksBulk(s.editor, { fileIds: [s.image.id, s.video.id, s.ready.id, s.financeFile.id], kind: 'raw' })
    expect(result.links.map((l) => l.name).sort()).toEqual(['P-0142_ig_1.mp4', 'banner.jpg'])
    expect(result.links.every((l) => /\/r\/[A-Za-z0-9_-]{21}\/.+\.(jpg|mp4)$/.test(l.url))).toBe(true)
    expect(result.skipped).toEqual(expect.arrayContaining([
      expect.objectContaining({ fileId: s.ready.id, reason: 'not supported for this link type' }),
      expect.objectContaining({ fileId: s.financeFile.id, name: null, reason: 'no edit rights' }), // never leaks names
    ]))
    const again = await createShareLinksBulk(s.editor, { fileIds: [s.image.id], kind: 'raw' })
    expect(again.links[0].url).toBe(result.links.find((l) => l.fileId === s.image.id)?.url) // reused, not duplicated
  })

  it('works for folder grants and refuses read-only people', async () => {
    const [ravi] = await db.insert(users).values({ googleSub: 'g-r', email: 'r@example.com', name: 'R', status: 'approved', role: 'user' }).returning()
    await setFolderAccess(s.owner, ravi.id, [{ folderId: s.ready.id, canEdit: true }])
    expect((await createShareLinksBulk(ravi, { fileIds: [s.image.id, s.secret.id], kind: 'edit' })).links.map((l) => l.fileId)).toEqual([s.image.id])
    expect((await createShareLinksBulk(s.viewer, { fileIds: [s.image.id] })).links).toEqual([])
  })
})

describe('appearance (F26)', () => {
  it('accepts the defaults and builds CSS only from validated values', () => {
    expect(() => assertReadable(DEFAULT_APPEARANCE)).not.toThrow()
    const css = themeCss({ ...DEFAULT_APPEARANCE, font: 'serif', radius: 10 })
    expect(css).toContain('--color-primary:#005FB8')
    expect(css).toContain('--radius-md:10px')
    expect(css).toContain('Georgia')
    expect(css).toMatch(/^:root\{[^{}]+\}\.dark\{[^{}]+\}$/)
  })

  it('rejects CSS injection, unknown fonts and unreadable colours', () => {
    expect(AppearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, light: { ...DEFAULT_APPEARANCE.light, primary: 'red;}body{display:none' } }).success).toBe(false)
    expect(AppearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, font: 'Comic Sans' }).success).toBe(false)
    expect(AppearanceSchema.safeParse({ ...DEFAULT_APPEARANCE, radius: 99 }).success).toBe(false)
    expect(() => assertReadable({ ...DEFAULT_APPEARANCE, light: { ...DEFAULT_APPEARANCE.light, background: '#222222' } })).toThrow(/hard to read/)
    expect(() => assertReadable({ ...DEFAULT_APPEARANCE, dark: { ...DEFAULT_APPEARANCE.dark, primary: '#252525' } })).toThrow(/stand out/)
  })

  it('saves, serves and falls back to defaults', async () => {
    expect(await getAppearance()).toEqual(DEFAULT_APPEARANCE)
    const custom = { ...DEFAULT_APPEARANCE, light: { ...DEFAULT_APPEARANCE.light, primary: '#7A1FA2' }, radius: 12 }
    await saveAppearance(s.owner.id, custom)
    expect(await getAppearance()).toEqual(custom)
  })

  it('picks readable button text and computes WCAG contrast', () => {
    expect(onColor('#005FB8')).toBe('#FFFFFF')
    expect(onColor('#60CDFF')).toBe('#000000')
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 0)
  })
})

describe('per-request cache (F27)', () => {
  it('loads once inside a request and never caches outside one', async () => {
    const load = vi.fn(async () => 42)
    await withRequestCache(async () => {
      await requestMemo('k', load)
      await requestMemo('k', load)
    })
    expect(load).toHaveBeenCalledTimes(1)
    await requestMemo('k', load)
    await requestMemo('k', load)
    expect(load).toHaveBeenCalledTimes(3)
  })
})

describe('owner protection (architecture §6a)', () => {
  it('nobody can demote, suspend or change the owner, and only the owner manages roles and admins', async () => {
    await expect(updateUser(s.editor, s.owner.id, { status: 'suspended' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(s.owner, s.owner.id, { role: 'user' })).rejects.toMatchObject({ status: 403 })
    const [admin] = await db.insert(users).values({ googleSub: 'g-a', email: 'a@example.com', name: 'A', status: 'approved', role: 'admin' }).returning()
    await expect(updateUser(admin, s.owner.id, { status: 'suspended' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(admin, s.editor.id, { role: 'admin' })).rejects.toMatchObject({ status: 403 })
    await expect(updateUser(s.owner, s.editor.id, { role: 'admin' })).resolves.toMatchObject({ role: 'admin' })
  })
})
