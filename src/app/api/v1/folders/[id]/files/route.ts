// Purpose: GET/POST /api/v1/folders/:id/files — list files newest first (EG contract) or upload a small file.
import { defineRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { FolderFilesQuerySchema, listFolderFiles } from '@/server/services/api-files'
import { uploadSmallFile } from '@/server/services/uploads'
import { AppError } from '@/server/api/errors'

export const GET = defineRoute({
  auth: 'either',
  scope: 'files:read',
  params: UuidParam,
  query: FolderFilesQuerySchema,
  handler: async ({ actor, params, query }) => listFolderFiles(await loadFileForActor(actor, params.id, 'read', { folder: true }), query),
})

export const POST = defineRoute({
  auth: 'either',
  scope: 'files:write',
  role: 'editor',
  params: UuidParam,
  status: 201,
  handler: async ({ req, actor, params }) => {
    const form = await req.formData().catch(() => {
      throw new AppError('VALIDATION', 'Send multipart/form-data with a "file" field')
    })
    return uploadSmallFile(actor, params.id, form)
  },
})
