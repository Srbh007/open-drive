// Purpose: GET /api/v1/dashboard — storage per Drive and recent files.
import { defineRoute } from '@/server/api/route'
import { dashboardFor } from '@/server/services/drives'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => dashboardFor(actor.user) })
