// Purpose: PATCH/DELETE /api/v1/drives/:id — relabel or disconnect a Drive (any approved user).
import { defineRoute, UuidParam } from '@/server/api/route'
import { disconnectDrive, updateDrive, UpdateDriveSchema } from '@/server/services/drives'

export const PATCH = defineRoute({
  auth: 'session',
 
  params: UuidParam,
  body: UpdateDriveSchema,
  handler: ({ actor, params, body }) => updateDrive(actor.user, params.id, body),
})

export const DELETE = defineRoute({
  auth: 'session',
 
  params: UuidParam,
  handler: ({ actor, params }) => disconnectDrive(actor.user, params.id),
})
