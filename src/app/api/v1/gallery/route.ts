// Purpose: GET /api/v1/gallery — every photo and video the user can see, newest first, paged.
import { defineRoute } from '@/server/api/route'
import { GalleryQuerySchema, listGallery } from '@/server/services/items'

export const GET = defineRoute({ auth: 'session', query: GalleryQuerySchema, handler: ({ actor, query }) => listGallery(actor.user, query) })
