// Purpose: DELETE /api/v1/webhooks/:id — remove a webhook (keys only their own).
import { defineRoute, UuidParam } from '@/server/api/route'
import { deleteWebhook } from '@/server/services/webhooks'

export const DELETE = defineRoute({ auth: 'either', scope: 'webhooks:manage', role: 'owner', params: UuidParam, handler: ({ actor, params }) => deleteWebhook(actor, params.id) })
