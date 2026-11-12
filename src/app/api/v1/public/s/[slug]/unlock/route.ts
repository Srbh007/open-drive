// Purpose: POST /api/v1/public/s/:slug/unlock — password form for a protected share link; always redirects back.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { getLinkInfo, verifyPassword } from '@/server/services/share-links'
import { unlockLimit } from '@/server/ratelimit'
import { clientIp, setUnlockCookie } from '@/server/link-access'
import { writeAudit } from '@/server/audit'

const Params = z.object({ slug: z.string().regex(/^[A-Za-z0-9_-]{21}$/) })

async function tryUnlock(slug: string, password: unknown, ip: string): Promise<boolean> {
  try {
    const link = await getLinkInfo(slug)
    if (!link.passwordHash || typeof password !== 'string' || password.length > 128) return false
    if (!(await verifyPassword(password, link.passwordHash))) return false
    await setUnlockCookie(slug)
    await writeAudit('link.unlock', link.fileId, undefined, slug, ip)
    return true
  } catch {
    return false // unknown, revoked or expired links get the same generic error as a wrong password
  }
}

export const POST = defineRoute({
  auth: 'public',
  params: Params,
  handler: async ({ req, params }) => {
    const back = new URL('/s/' + encodeURIComponent(params.slug), req.url)
    const ip = clientIp(req)
    if (!(await unlockLimit.limit(ip + ':' + params.slug)).success) {
      back.searchParams.set('error', 'rate')
      return NextResponse.redirect(back, 303)
    }
    const form = await req.formData().catch(() => new FormData())
    if (!(await tryUnlock(params.slug, form.get('password'), ip))) back.searchParams.set('error', 'password')
    return NextResponse.redirect(back, 303)
  },
})
