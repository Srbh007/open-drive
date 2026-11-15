// Purpose: GET/POST /api/v1/teams — list teams (owner: all, admin: led) and create one (owner).
import { defineRoute } from '@/server/api/route'
import { createTeam, listTeams, TeamInputSchema } from '@/server/services/teams'

export const GET = defineRoute({ auth: 'session', role: 'admin', handler: ({ actor }) => listTeams(actor.user) })

export const POST = defineRoute({
  auth: 'session',
  role: 'owner',
  status: 201,
  body: TeamInputSchema,
  handler: ({ actor, body }) => createTeam(actor.user, body),
})
