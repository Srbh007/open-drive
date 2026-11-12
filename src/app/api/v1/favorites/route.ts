// Purpose: GET /api/v1/favorites — the user's favorite files across visible Drives, paged.
import { defineRoute } from '@/server/api/route'
import { PageQuerySchema } from '@/server/api/pagination'
import { listFavorites } from '@/server/services/items'

export const GET = defineRoute({ auth: 'session', query: PageQuerySchema, handler: ({ actor, query }) => listFavorites(actor.user, query) })
