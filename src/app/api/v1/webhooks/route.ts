// Purpose: GET/POST /api/v1/webhooks — list or register webhooks (admin session or key with webhooks:manage).
import { defineRoute } from '@/server/api/route'
import { createWebhook, CreateWebhookSchema, listWebhooks } from '@/server/services/webhooks'

export const GET = defineRoute({ auth: 'either', scope: 'webhooks:manage', role: 'admin', handler: ({ actor }) => listWebhooks(actor) })

export const POST = defineRoute({
  auth: 'either',
  scope: 'webhooks:manage',
  role: 'admin',
  body: CreateWebhookSchema,
  status: 201,
  handler: ({ actor, body }) => createWebhook(actor, body),
})
