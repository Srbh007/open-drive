// Purpose: POST /api/v1/public/s/:slug/upload-complete — index a guest upload after Google finished it.
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { getLinkTarget } from '@/server/services/share-links'
import { uploadLimit } from '@/server/ratelimit'
import { clientIp, requireUnlocked } from '@/server/link-access'
import { completeLinkUpload } from '@/server/services/uploads'
import { writeAudit } from '@/server/audit'

const Params = z.object({ slug: z.string() })
const Body = z.object({ providerFileId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/) })

export const POST = defineRoute({
  auth: 'public',
  params: Params,
  body: Body,
  handler: async ({ req, params, body }) => {
    const ip = clientIp(req)
    if (!(await uploadLimit.limit(ip)).success) throw new AppError('RATE_LIMITED', 'Too many requests', undefined, { 'Retry-After': '60' })
    const { link, file } = await getLinkTarget(params.slug)
    if (link.kind !== 'edit') throw new AppError('FORBIDDEN', 'This link does not allow uploads')
    await requireUnlocked(link)
    const row = await completeLinkUpload(file, body.providerFileId)
    await writeAudit('link.upload', row.id, undefined, params.slug, ip)
    return { name: row.name, size: row.size }
  },
})
