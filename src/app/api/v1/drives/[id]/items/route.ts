// Purpose: GET /api/v1/drives/:id/items — folder children from the index, folders first, paged.
import { defineRoute, UuidParam } from '@/server/api/route'
import { ItemsQuerySchema, listItems } from '@/server/services/items'

export const GET = defineRoute({
  auth: 'session',
  params: UuidParam,
  query: ItemsQuerySchema,
  handler: ({ actor, params, query }) => listItems(actor.user, params.id, query),
})
