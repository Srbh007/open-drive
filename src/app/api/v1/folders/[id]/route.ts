// Purpose: GET /api/v1/folders/:id — folder details (EG contract).
import { defineRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { toApiFolder } from '@/server/services/api-files'

export const GET = defineRoute({
  auth: 'either',
  scope: 'files:read',
  params: UuidParam,
  handler: async ({ actor, params }) => toApiFolder(await loadFileForActor(actor, params.id, 'read', { folder: true })),
})
