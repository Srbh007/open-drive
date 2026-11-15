// Purpose: PATCH/DELETE /api/v1/teams/:id — rename a team, change its admin, or delete it (owner).
import { defineRoute, UuidParam } from '@/server/api/route'
import { deleteTeam, TeamPatchSchema, updateTeam } from '@/server/services/teams'

export const PATCH = defineRoute({
  auth: 'session',
  role: 'owner',
  params: UuidParam,
  body: TeamPatchSchema,
  handler: ({ actor, params, body }) => updateTeam(actor.user, params.id, body),
})

export const DELETE = defineRoute({
  auth: 'session',
  role: 'owner',
  params: UuidParam,
  handler: ({ actor, params }) => deleteTeam(actor.user, params.id),
})
