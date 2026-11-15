// Purpose: GET/PUT /api/v1/admin/users/:id/drive-access — which Drives a member sees and can edit.
import { defineRoute, UuidParam } from '@/server/api/route'
import { DriveAccessListSchema, getDriveAccess, setDriveAccess } from '@/server/services/users'

export const GET = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  handler: ({ actor, params }) => getDriveAccess(actor.user, params.id),
})

export const PUT = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  body: DriveAccessListSchema,
  handler: ({ actor, params, body }) => setDriveAccess(actor.user, params.id, body),
})
