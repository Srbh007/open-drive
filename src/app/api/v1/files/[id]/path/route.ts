// Purpose: GET /api/v1/files/:id/path — breadcrumb chain [{ id, name }] from the top folder, in one request.
import { defineRoute, UuidParam } from '@/server/api/route'
import { folderPath } from '@/server/services/items'

export const GET = defineRoute({ auth: 'session', params: UuidParam, handler: ({ actor, params }) => folderPath(actor.user, params.id) })
