// Purpose: POST /api/v1/teams/:id/members — add a user to a team by email (owner or the team's admin).
import { defineRoute, UuidParam } from '@/server/api/route'
import { addMember, AddMemberSchema } from '@/server/services/teams'

export const POST = defineRoute({
  auth: 'session',
  role: 'admin',
  status: 201,
  params: UuidParam,
  body: AddMemberSchema,
  handler: ({ actor, params, body }) => addMember(actor.user, params.id, body),
})
