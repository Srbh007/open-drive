// Purpose: PUT /api/v1/admin/users/:id/password — owner or team admin resets a forgotten password (owner decision D4).
import { defineRoute, UuidParam } from '@/server/api/route'
import { ResetPasswordSchema, resetPassword } from '@/server/services/auth-credentials'

export const PUT = defineRoute({ auth: 'session', role: 'admin', params: UuidParam, body: ResetPasswordSchema, handler: ({ actor, params, body }) => resetPassword(actor.user, params.id, body) })
