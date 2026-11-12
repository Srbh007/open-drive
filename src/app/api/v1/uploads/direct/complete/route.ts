// Purpose: POST /api/v1/uploads/direct/complete — index a finished browser upload and return its links.
import { defineRoute } from '@/server/api/route'
import { completeDirect, DirectCompleteSchema } from '@/server/services/uploads'

export const POST = defineRoute({ auth: 'session', role: 'editor', body: DirectCompleteSchema, handler: ({ actor, body }) => completeDirect(actor.user, body) })
