// Purpose: GET/PATCH /api/v1/files/:id/annotations — caption, description, tags, favorite.
import { defineRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { AnnotationSchema, getAnnotation, saveAnnotation } from '@/server/services/items'
import { writeAudit } from '@/server/audit'

export const GET = defineRoute({
  auth: 'session',
  params: UuidParam,
  handler: async ({ actor, params }) => {
    await loadFileForActor(actor, params.id, 'read')
    return getAnnotation(params.id, actor.user.id)
  },
})

export const PATCH = defineRoute({
  auth: 'session',
  params: UuidParam,
  body: AnnotationSchema,
  handler: async ({ actor, params, body }) => {
    // A favorite is a personal bookmark any viewer may set; captions and tags need edit rights.
    const onlyFavorite = Object.keys(body).every((k) => k === 'favorite')
    await loadFileForActor(actor, params.id, onlyFavorite ? 'read' : 'write')
    const result = await saveAnnotation(params.id, actor.user.id, body)
    await writeAudit('file.annotate', params.id, actor.user.id)
    return result
  },
})
