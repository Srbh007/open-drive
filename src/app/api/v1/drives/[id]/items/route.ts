// Purpose: GET /api/v1/drives/:id/items — folder children from the index, folders first, paged; kicks a sync if stale (OD-138).
import { defineRoute, UuidParam } from '@/server/api/route'
import { ItemsQuerySchema, listItems } from '@/server/services/items'
import { kickSync } from '@/server/services/sync-control'

// The sync kicked in after() runs inside this invocation.
export const maxDuration = 300

export const GET = defineRoute({
  auth: 'session',
  params: UuidParam,
  query: ItemsQuerySchema,
  handler: async ({ actor, params, query }) => {
    const page = await listItems(actor.user, params.id, query) // checks access first, so only visible Drives are kicked
    await kickSync(() => [params.id])
    return page
  },
})
