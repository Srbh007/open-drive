// Purpose: GET /api/v1/admin/users — team list for admins.
import { defineRoute } from '@/server/api/route'
import { listUsers } from '@/server/services/users'

export const GET = defineRoute({ auth: 'session', role: 'admin', handler: ({ actor }) => listUsers(actor.user) })
