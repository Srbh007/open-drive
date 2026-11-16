// Purpose: POST /api/v1/files/:id/public-link — permanent public raw (/r) or image (/i) link, for API keys and users.
import { defineRoute, UuidParam } from '@/server/api/route'
import { createPublicLink, PublicLinkSchema } from '@/server/services/share-links'

export const POST = defineRoute({
  auth: 'either',
  scope: 'links:create',
  params: UuidParam,
  body: PublicLinkSchema,
  status: 201,
  handler: ({ actor, params, body }) => createPublicLink(actor, params.id, body),
})
