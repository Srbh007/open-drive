// Purpose: POST /api/v1/public/s/:slug/upload-session — guest upload into an edit link's folder or file.
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { getLinkTarget } from '@/server/services/share-links'
import { uploadLimit } from '@/server/ratelimit'
import { clientIp, requireUnlocked } from '@/server/link-access'
import { createLinkUploadSession } from '@/server/services/uploads'

const Params = z.object({ slug: z.string() })

export const POST = defineRoute({
  auth: 'public',
  params: Params,
  handler: async ({ req, params }) => {
    if (!(await uploadLimit.limit(clientIp(req))).success) throw new AppError('RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '60' })
    const { link, file } = await getLinkTarget(params.slug)
    if (link.kind !== 'edit') throw new AppError('FORBIDDEN', 'This link does not allow uploads')
    await requireUnlocked(link)
    return createLinkUploadSession(file, await req.json().catch(() => ({})))
  },
})
