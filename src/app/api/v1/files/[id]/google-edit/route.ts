// Purpose: POST /api/v1/files/:id/google-edit — grant the user writer access and return Google's editor URL.
import { defineRoute, UuidParam } from '@/server/api/route'
import { openInGoogle } from '@/server/services/file-ops'

export const POST = defineRoute({ auth: 'session', role: 'editor', params: UuidParam, handler: ({ actor, params }) => openInGoogle(actor.user, params.id) })
