// Purpose: a session object without user.id is treated as signed out (OD-136 A5).
import { describe, expect, it, vi } from 'vitest'
// (describe/it imported above)

// auth(handler) returns the handler itself so the test can call it with a fake request.
vi.mock('@/server/auth', () => ({ auth: (fn: unknown) => fn }))

const mw = (await import('./middleware')).default as unknown as (req: unknown) => Response

const req = (path: string, authObj: unknown) => ({ nextUrl: new URL(`https://drive.example.com${path}`), auth: authObj })

describe('middleware session check', () => {
  it.each([
    ['null', null],
    ['empty object', {}],
    ['user without id', { user: { status: 'approved' } }],
    ['empty id', { user: { id: '', status: 'approved' } }],
    ['non-string id', { user: { id: 5, status: 'approved' } }],
  ])('redirects to /login for %s', (_n, a) => {
    const res = mw(req('/files', a))
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/login?from=%2Ffiles')
  })

  it('lets an approved user through and keeps public paths open', () => {
    expect(mw(req('/files', { user: { id: 'u1', status: 'approved' } })).headers.get('location')).toBeNull()
    expect(mw(req('/s/abc', null)).headers.get('location')).toBeNull()
  })

  it('does not bounce a malformed session away from /login', () => {
    expect(mw(req('/login', { user: {} })).headers.get('location')).toBeNull()
  })
})
