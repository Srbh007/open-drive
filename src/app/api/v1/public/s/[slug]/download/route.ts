// Purpose: GET /api/v1/public/s/:slug/download — public preview/download for a share link (rate-limited, Range).
import { z } from 'zod'
import { defineByteRoute } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { getLinkTarget } from '@/server/services/share-links'
import { linkPageLimit } from '@/server/ratelimit'
import { clientIp, requireUnlocked } from '@/server/link-access'
import { streamFile } from '@/server/google/media'

export const runtime = 'nodejs'
export const maxDuration = 300

const Params = z.object({ slug: z.string() })
const Query = z.object({ download: z.enum(['1', '0']).default('0') })

export const GET = defineByteRoute({
  auth: 'public',
  params: Params,
  query: Query,
  handler: async ({ req, params, query }) => {
    if (!(await linkPageLimit.limit(clientIp(req))).success) throw new AppError('RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '60' })
    const { link, file } = await getLinkTarget(params.slug)
    await requireUnlocked(link)
    return streamFile(file, { range: req.headers.get('range'), signal: req.signal, cacheControl: 'private, max-age=0', disposition: query.download === '1' ? 'attachment' : 'inline', headers: { 'x-robots-tag': 'noindex' } })
  },
})
