// Purpose: PATCH /api/v1/admin/users/:id — approve, suspend or change a member's role.
import { defineRoute, UuidParam } from '@/server/api/route'
import { updateUser, UpdateUserSchema } from '@/server/services/users'

export const PATCH = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  body: UpdateUserSchema,
  handler: ({ actor, params, body }) => updateUser(actor.user, params.id, body),
})
