// Purpose: GET /api/v1/files/:id/content — stream a file to the portal viewers with Range (private).
import { z } from 'zod'
import { defineByteRoute, UuidParam } from '@/server/api/route'
import { loadFileForActor } from '@/server/access'
import { streamFile } from '@/server/google/media'

export const runtime = 'nodejs'
export const maxDuration = 300

// `v` (the file's Drive version) and `u` (the signed-in user's id) make the URL unique per file version and per person,
// so the browser may keep the bytes for a few minutes: an edited file gets a new URL, and another person signing in on
// the same browser never gets someone else's cached copy (the URL differs, so the request reaches this access check).
const Query = z.object({
  download: z.enum(['1', '0']).default('0'),
  v: z.string().max(200).optional(),
  u: z.string().uuid().optional(),
})
const BROWSER_CACHE = 'private, max-age=600'

export const GET = defineByteRoute({
  auth: 'session',
  params: UuidParam,
  query: Query,
  handler: async ({ req, actor, params, query }) => {
    const file = await loadFileForActor(actor, params.id, 'read', { folder: false })
    const cacheable = query.v !== undefined && query.v === file.version && actor.kind === 'user' && query.u === actor.user.id
    return streamFile(file, {
      range: req.headers.get('range'),
      signal: req.signal,
      cacheControl: cacheable ? BROWSER_CACHE : 'private, max-age=0',
      disposition: query.download === '1' ? 'attachment' : 'inline',
    })
  },
})
