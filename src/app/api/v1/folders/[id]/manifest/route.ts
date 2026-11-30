// Purpose: GET /api/v1/folders/:id/manifest — every file under a folder (recursive) with its ZIP path (OD-137 D7).
import { defineRoute, UuidParam } from '@/server/api/route'
import { folderManifest, ManifestQuerySchema } from '@/server/services/manifest'

export const GET = defineRoute({
  auth: 'session',
  params: UuidParam,
  query: ManifestQuerySchema,
  handler: ({ actor, params, query }) => folderManifest(actor.user, params.id, query),
})
