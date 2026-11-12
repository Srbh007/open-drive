// Purpose: GET/HEAD /r/:slug/:filename — public raw link: anyone with the URL gets the file bytes (prd F23).
import { z } from 'zod'
import { after } from 'next/server'
import { defineByteRoute } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { getLinkTarget, countLinkView } from '@/server/services/share-links'
import { rawLinkLimit } from '@/server/ratelimit'
import { clientIp } from '@/server/link-access'
import { streamFile } from '@/server/google/media'
import { log } from '@/server/log'

export const runtime = 'nodejs'
export const maxDuration = 300
export const dynamic = 'force-dynamic'

const Params = z.object({ slug: z.string().max(40), filename: z.string().max(1024) })

function handle(head: boolean) {
  return defineByteRoute({
    auth: 'public',
    params: Params,
    handler: async ({ req, params }) => {
      if (!(await rawLinkLimit.limit(clientIp(req))).success) throw new AppError('RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '60' })
      const { link, file } = await getLinkTarget(params.slug)
      if (link.kind !== 'raw') throw new AppError('NOT_FOUND', 'Link not found')
      if (!head) after(() => countLinkView(link.id).catch((err) => log.warn('View count failed', { err: String(err) })))
      return streamFile(file, {
        range: req.headers.get('range'),
        signal: req.signal,
        // Never cached on the CDN, so Revoke takes effect on the very next request (prd F23).
        cacheControl: 'private, no-store',
        head,
        headers: { 'x-robots-tag': 'noindex, nofollow', 'access-control-allow-origin': '*' },
      })
    },
  })
}

export const GET = handle(false)
export const HEAD = handle(true)
