// Purpose: PUT /api/v1/me/password — set or change the signed-in user's own password.
import { defineRoute } from '@/server/api/route'
import { auth } from '@/server/auth'
import { ChangePasswordSchema, changePassword } from '@/server/services/auth-credentials'

// The session says how and when it signed in: a recent Google sign-in may replace a forgotten password (owner decision D4).
export const PUT = defineRoute({ auth: 'session', body: ChangePasswordSchema, handler: async ({ actor, body }) => changePassword(actor.user, body, (await auth())?.user) })
