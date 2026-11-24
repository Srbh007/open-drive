// Purpose: GET /i/:slug(.jpg) — public image bytes for product pages, cached on the CDN (prd F8).
import { z } from 'zod'
import { defineByteRoute } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { getLinkTarget } from '@/server/services/share-links'
import { imageLimit } from '@/server/ratelimit'
import { clientIp } from '@/server/link-access'
import { streamFile } from '@/server/google/media'

export const runtime = 'nodejs'

const Params = z.object({ slug: z.string().max(40).transform((s) => s.replace(/\.(jpe?g|png|webp|gif|avif)$/i, '')) })

export const GET = defineByteRoute({
  auth: 'public',
  params: Params,
  handler: async ({ req, params }) => {
    if (!(await imageLimit.limit(clientIp(req))).success) throw new AppError('RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '60' })
    const { link, file } = await getLinkTarget(params.slug)
    if (link.kind !== 'image' || !file.mimeType.startsWith('image/')) throw new AppError('NOT_FOUND', 'Not found')
    // One day at the CDN (not a year, not immutable): a revoked or no-longer-allowed image link must stop serving
    // within about a day; a one-hour stale-while-revalidate keeps product pages fast without stretching that bound.
    const cacheControl = 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=3600'
    return streamFile(file, { signal: req.signal, cacheControl, headers: { 'x-robots-tag': 'noindex' } })
  },
})
