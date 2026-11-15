// Purpose: DELETE /api/v1/teams/:id/members/:userId — remove a member from a team (owner or the team's admin).
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { removeMember } from '@/server/services/teams'

const Params = z.object({ id: z.string().uuid(), userId: z.string().uuid() })

export const DELETE = defineRoute({
  auth: 'session',
  role: 'admin',
  params: Params,
  handler: ({ actor, params }) => removeMember(actor.user, params.id, params.userId),
})
