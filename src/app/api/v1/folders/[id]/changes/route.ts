// Purpose: GET /api/v1/folders/:id/changes — created/updated/deleted events after a cursor (EG contract).
import { defineRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { ChangesQuerySchema, listChanges } from '@/server/services/events'

export const GET = defineRoute({
  auth: 'either',
  scope: 'files:read',
  params: UuidParam,
  query: ChangesQuerySchema,
  handler: async ({ actor, params, query }) => listChanges(await loadFileForActor(actor, params.id, 'read', { folder: true }), query),
})
