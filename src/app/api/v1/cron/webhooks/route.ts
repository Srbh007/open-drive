// Purpose: GET /api/v1/cron/webhooks — Vercel Cron (1 min): deliver due webhook attempts.
import { defineRoute } from '@/server/api/route'
import { deliverDue } from '@/server/services/webhooks'

export const maxDuration = 60

export const GET = defineRoute({ auth: 'cron', handler: () => deliverDue(50) })
