// Purpose: GET/POST /api/v1/custom-folders — list the caller's top-level custom folders, create one (OD-137).
import { defineRoute } from '@/server/api/route'
import { createCustomFolder, CustomFolderInputSchema, listCustomFolders } from '@/server/services/custom-folders'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => listCustomFolders(actor.user) })

export const POST = defineRoute({
  auth: 'session',
  body: CustomFolderInputSchema,
  status: 201,
  handler: ({ actor, body }) => createCustomFolder(actor.user, body),
})
