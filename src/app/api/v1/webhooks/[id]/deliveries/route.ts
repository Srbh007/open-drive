// Purpose: GET /api/v1/webhooks/:id/deliveries — last 100 delivery attempts.
import { defineRoute, UuidParam } from '@/server/api/route'
import { listDeliveries } from '@/server/services/webhooks'

export const GET = defineRoute({ auth: 'either', scope: 'webhooks:manage', role: 'admin', params: UuidParam, handler: ({ actor, params }) => listDeliveries(actor, params.id) })
