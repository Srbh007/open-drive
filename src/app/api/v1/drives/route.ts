// Purpose: GET /api/v1/drives — Drives the user can see, with storage and sync status.
import { defineRoute } from '@/server/api/route'
import { listDrivesForUser } from '@/server/services/drives'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => listDrivesForUser(actor.user) })
