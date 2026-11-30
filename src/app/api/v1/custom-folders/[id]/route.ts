// Purpose: GET/PATCH/DELETE /api/v1/custom-folders/:id — details, rename (also in Google), remove (files stay) (OD-137).
import { defineRoute, UuidParam } from '@/server/api/route'
import { CustomFolderPatchSchema, getCustomFolder, removeCustomFolder, renameCustomFolder } from '@/server/services/custom-folders'

export const GET = defineRoute({ auth: 'session', params: UuidParam, handler: ({ actor, params }) => getCustomFolder(actor.user, params.id) })

export const PATCH = defineRoute({
  auth: 'session',
  params: UuidParam,
  body: CustomFolderPatchSchema,
  handler: ({ actor, params, body }) => renameCustomFolder(actor.user, params.id, body),
})

export const DELETE = defineRoute({ auth: 'session', params: UuidParam, handler: ({ actor, params }) => removeCustomFolder(actor.user, params.id) })
