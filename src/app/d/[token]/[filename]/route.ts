// Purpose: GET/HEAD /d/:token/:filename — signed raw download for social platforms (prd F16). No session, no cookies.
import { z } from 'zod'
import { defineByteRoute } from '@/server/api/route'
import { verifyToken } from '@/server/services/signed-links'
import { loadPublicFile } from '@/server/services/public-files'
import { streamFile } from '@/server/google/media'

export const runtime = 'nodejs'
export const maxDuration = 300
export const dynamic = 'force-dynamic'

const Params = z.object({ token: z.string().max(200), filename: z.string().max(1024) })
const HEADERS = { 'x-robots-tag': 'noindex, nofollow' }

function handle(head: boolean) {
  return defineByteRoute({
    auth: 'public',
    params: Params,
    handler: async ({ req, params }) => {
      const file = await loadPublicFile(verifyToken(params.token), 'FORBIDDEN')
      return streamFile(file, { range: req.headers.get('range'), signal: req.signal, cacheControl: 'private, no-store', head, headers: HEADERS })
    },
  })
}

export const GET = handle(false)
export const HEAD = handle(true)
