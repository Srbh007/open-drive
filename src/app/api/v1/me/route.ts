// Purpose: GET /api/v1/me — the signed-in user (role decides which admin screens show).
import { defineRoute } from '@/server/api/route'
import { toPublicUser } from '@/server/services/users'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => toPublicUser(actor.user) })
