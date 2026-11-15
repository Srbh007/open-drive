// Purpose: GET/PUT /api/v1/admin/users/:id/folder-access — which folders a member can see or edit (prd F24).
import { defineRoute, UuidParam } from '@/server/api/route'
import { FolderAccessListSchema, getFolderAccess, setFolderAccess } from '@/server/services/users'

export const GET = defineRoute({ auth: 'session', role: 'admin', params: UuidParam, handler: ({ actor, params }) => getFolderAccess(actor.user, params.id) })

export const PUT = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  body: FolderAccessListSchema,
  handler: ({ actor, params, body }) => setFolderAccess(actor.user, params.id, body),
})
