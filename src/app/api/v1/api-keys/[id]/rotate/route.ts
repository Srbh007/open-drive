// Purpose: POST /api/v1/api-keys/:id/rotate — new secret (shown once), old one revoked (admin).
import { defineRoute, UuidParam } from '@/server/api/route'
import { rotateApiKey } from '@/server/services/api-keys'
import { writeAudit } from '@/server/audit'

export const POST = defineRoute({
  auth: 'session',
  role: 'owner',
  params: UuidParam,
  handler: async ({ actor, params }) => {
    const rotated = await rotateApiKey(params.id, actor.user.id)
    await writeAudit('api_key.rotate', params.id, actor.user.id)
    return rotated
  },
})
