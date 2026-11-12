// Purpose: POST /api/v1/folders — create a folder in a Drive (root or inside a folder).
import { defineRoute } from '@/server/api/route'
import { createFolder, NewFolderSchema } from '@/server/services/file-ops'

export const POST = defineRoute({
  auth: 'session',
  role: 'editor',
  body: NewFolderSchema,
  status: 201,
  handler: ({ actor, body }) => createFolder(actor.user, body),
})
