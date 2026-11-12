// Purpose: PATCH/DELETE /api/v1/drives/:id — relabel or disconnect a Drive (admin).
import { defineRoute, UuidParam } from '@/server/api/route'
import { disconnectDrive, updateDrive, UpdateDriveSchema } from '@/server/services/drives'

export const PATCH = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  body: UpdateDriveSchema,
  handler: ({ params, body }) => updateDrive(params.id, body),
})

export const DELETE = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  handler: ({ actor, params }) => disconnectDrive(params.id, actor.user.id),
})
