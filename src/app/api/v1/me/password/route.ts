// Purpose: PUT /api/v1/me/password — set or change the signed-in user's own password.
import { defineRoute } from '@/server/api/route'
import { ChangePasswordSchema, changePassword } from '@/server/services/auth-credentials'

export const PUT = defineRoute({ auth: 'session', body: ChangePasswordSchema, handler: ({ actor, body }) => changePassword(actor.user, body) })
