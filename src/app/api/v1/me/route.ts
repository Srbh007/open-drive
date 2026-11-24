// Purpose: GET /api/v1/me — the signed-in user (role decides which admin screens show).
import { defineRoute } from '@/server/api/route'
import { auth } from '@/server/auth'
import { currentUser } from '@/server/services/users'

// `via`/`viaAt` (how and when this session signed in) let Settings skip the current-password box after a recent Google sign-in (D4).
export const GET = defineRoute({ auth: 'session', handler: async ({ actor }) => currentUser(actor.user, (await auth())?.user) })
