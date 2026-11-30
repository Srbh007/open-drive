// Purpose: GET /api/v1/custom-folders/:id/manifest — every file in a custom folder tree with its ZIP path (OD-137 D7).
import { defineRoute, UuidParam } from '@/server/api/route'
import { customFolderManifest, ManifestQuerySchema } from '@/server/services/manifest'

export const GET = defineRoute({
  auth: 'session',
  params: UuidParam,
  query: ManifestQuerySchema,
  handler: ({ actor, params, query }) => customFolderManifest(actor.user, params.id, query),
})
