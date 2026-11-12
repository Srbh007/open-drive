// Purpose: POST /api/v1/uploads/:id/complete — finish a relayed upload and return the File.
import { z } from 'zod'
import { defineRoute, UuidParam } from '@/server/api/route'
import { completeRelay } from '@/server/services/uploads'

const Body = z.object({ title: z.string().trim().max(500).optional() }).default({})

export const POST = defineRoute({
  auth: 'either',
  scope: 'files:write',
  params: UuidParam,
  body: Body,
  handler: ({ actor, params, body }) => completeRelay(actor, params.id, body.title),
})
