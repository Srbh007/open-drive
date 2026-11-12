// Purpose: GET /api/v1/search — name, product title, caption and tag search across visible Drives.
import { defineRoute } from '@/server/api/route'
import { searchFiles, SearchQuerySchema } from '@/server/services/items'

export const GET = defineRoute({ auth: 'session', query: SearchQuerySchema, handler: ({ actor, query }) => searchFiles(actor.user, query) })
