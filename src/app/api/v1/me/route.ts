// Purpose: GET /api/v1/me — the signed-in user (role decides which admin screens show).
import { defineRoute } from '@/server/api/route'
import { currentUser } from '@/server/services/users'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => currentUser(actor.user) })
