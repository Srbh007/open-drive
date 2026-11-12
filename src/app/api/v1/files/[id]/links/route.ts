// Purpose: POST /api/v1/files/:id/links — temporary signed raw download link (EG contract, prd F16).
import { defineRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { createSignedLink, CreateSignedLinkSchema } from '@/server/services/signed-links'
import { AppError } from '@/server/api/errors'

export const POST = defineRoute({
  auth: 'either',
  scope: 'links:create',
  params: UuidParam,
  status: 201,
  handler: async ({ req, actor, params }) => {
    const raw: unknown = await req.json().catch(() => ({}))
    const parsed = CreateSignedLinkSchema.safeParse(raw ?? {})
    if (!parsed.success) throw new AppError('VALIDATION', 'expiresInSeconds must be an integer between 60 and 86400')
    const file = await loadFileForActor(actor, params.id, 'read', { folder: false })
    return createSignedLink(file, parsed.data.expiresInSeconds)
  },
})
