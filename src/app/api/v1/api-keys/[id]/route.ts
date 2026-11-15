// Purpose: PATCH/DELETE /api/v1/api-keys/:id — edit or revoke a key (admin).
import { defineRoute, UuidParam } from '@/server/api/route'
import { revokeApiKey, updateApiKey, UpdateKeySchema } from '@/server/services/api-keys'
import { writeAudit } from '@/server/audit'

export const PATCH = defineRoute({ auth: 'session', role: 'owner', params: UuidParam, body: UpdateKeySchema, handler: ({ params, body }) => updateApiKey(params.id, body) })

export const DELETE = defineRoute({
  auth: 'session',
  role: 'owner',
  params: UuidParam,
  handler: async ({ actor, params }) => {
    await revokeApiKey(params.id)
    await writeAudit('api_key.revoke', params.id, actor.user.id)
    return { id: params.id }
  },
})
