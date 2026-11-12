// Purpose: POST /api/v1/uploads/direct — portal upload: Google resumable session the browser PUTs to directly.
import { defineRoute } from '@/server/api/route'
import { createDirectSession, DirectSessionSchema } from '@/server/services/uploads'

export const POST = defineRoute({ auth: 'session', role: 'editor', body: DirectSessionSchema, handler: ({ actor, body }) => createDirectSession(actor.user, body) })
