// Purpose: GET /api/v1/api-keys/:id/usage — last 100 calls made with a key (admin).
import { defineRoute, UuidParam } from '@/server/api/route'
import { keyUsage } from '@/server/services/api-keys'

export const GET = defineRoute({ auth: 'session', role: 'admin', params: UuidParam, handler: ({ params }) => keyUsage(params.id) })
