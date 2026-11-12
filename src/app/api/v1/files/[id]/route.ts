// Purpose: GET/PATCH/DELETE /api/v1/files/:id — details (EG File for keys), rename/move/title, trash.
import { defineRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { toApiFiles } from '@/server/services/api-files'
import { getFileItem, patchFile, PatchFileSchema, trashFiles } from '@/server/services/file-ops'

export const GET = defineRoute({
  auth: 'either',
  scope: 'files:read',
  params: UuidParam,
  handler: async ({ actor, params }) => {
    if (actor.kind === 'user') return getFileItem(actor, params.id)
    const [file] = await toApiFiles([await loadFileForActor(actor, params.id, 'read', { folder: false })])
    return file
  },
})

export const PATCH = defineRoute({
  auth: 'session',
  role: 'editor',
  params: UuidParam,
  body: PatchFileSchema,
  handler: ({ actor, params, body }) => patchFile(actor.user, params.id, body),
})

export const DELETE = defineRoute({
  auth: 'session',
  role: 'editor',
  params: UuidParam,
  handler: ({ actor, params }) => trashFiles(actor.user, [params.id]),
})
