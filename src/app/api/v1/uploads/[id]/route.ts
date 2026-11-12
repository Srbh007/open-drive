// Purpose: PUT /api/v1/uploads/:id — send one chunk (Content-Range, ≤ 4 MiB) of a relayed upload.
import { defineRoute, UuidParam } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { putRelayChunk, RELAY_CHUNK_BYTES } from '@/server/services/uploads'

export const PUT = defineRoute({
  auth: 'either',
  scope: 'files:write',
  params: UuidParam,
  handler: async ({ req, actor, params }) => {
    const declared = Number(req.headers.get('content-length') ?? '0')
    if (declared > RELAY_CHUNK_BYTES) throw new AppError('TOO_LARGE', 'Chunks must be at most 4 MiB')
    return putRelayChunk(actor, params.id, req.headers.get('content-range'), await req.arrayBuffer())
  },
})
