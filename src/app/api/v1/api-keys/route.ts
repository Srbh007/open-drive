// Purpose: GET/POST /api/v1/api-keys — list keys or create one (secret shown once) (admin).
import { defineRoute } from '@/server/api/route'
import { createApiKey, CreateKeySchema, listApiKeys } from '@/server/services/api-keys'
import { writeAudit } from '@/server/audit'

export const GET = defineRoute({ auth: 'session', role: 'owner', handler: () => listApiKeys() })

export const POST = defineRoute({
  auth: 'session',
  role: 'owner',
  body: CreateKeySchema,
  status: 201,
  handler: async ({ actor, body }) => {
    const created = await createApiKey(body, actor.user.id)
    await writeAudit('api_key.create', created.apiKey.id, actor.user.id)
    return created
  },
})
