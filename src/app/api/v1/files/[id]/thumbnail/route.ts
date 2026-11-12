// Purpose: GET /api/v1/files/:id/thumbnail — thumbnail bytes (session or API key with files:read).
import { z } from 'zod'
import { defineByteRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { fetchThumbnail } from '@/server/google/thumbnails'

export const runtime = 'nodejs'

const Query = z.object({ size: z.enum(['s', 'm', 'l']).default('s') })

export const GET = defineByteRoute({
  auth: 'either',
  scope: 'files:read',
  params: UuidParam,
  query: Query,
  handler: async ({ req, actor, params, query }) => {
    const file = await loadFileForActor(actor, params.id, 'read')
    return fetchThumbnail(file, query.size, req)
  },
})
