// Purpose: POST /api/v1/uploads — start a relayed (chunked) upload for API clients (EG contract).
import { defineRoute } from '@/server/api/route'
import { createRelaySession, RelaySessionSchema } from '@/server/services/uploads'

export const POST = defineRoute({
  auth: 'either',
  scope: 'files:write',
  role: 'editor',
  body: RelaySessionSchema,
  status: 201,
  handler: ({ actor, body }) => createRelaySession(actor, body),
})
