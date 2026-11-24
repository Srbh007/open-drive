// Purpose: GET /api/v1/cron/cleanup — Vercel Cron (daily): retention purge of logs, events, deliveries, uploads, then a webhook retry pass.
import { defineRoute } from '@/server/api/route'
import { purgeExpired } from '@/server/services/cron'

// The purge plus a 60 s webhook retry budget (and one overrunning request) needs more than the default limit.
export const maxDuration = 300

export const GET = defineRoute({ auth: 'cron', handler: () => purgeExpired() })
