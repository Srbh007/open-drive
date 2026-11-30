// Purpose: GET /api/v1/custom-folders/:id/items — files from every Drive part of a custom folder, merged and paged (OD-137).
import { defineRoute, UuidParam } from '@/server/api/route'
import { CustomFolderItemsQuerySchema, listCustomFolderItems } from '@/server/services/custom-folders'

export const GET = defineRoute({
  auth: 'session',
  params: UuidParam,
  query: CustomFolderItemsQuerySchema,
  handler: ({ actor, params, query }) => listCustomFolderItems(actor.user, params.id, query),
})
