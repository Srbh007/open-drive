// Purpose: GET /api/v1/cron/cleanup — Vercel Cron (daily): retention purge of logs, events, deliveries, uploads.
import { defineRoute } from '@/server/api/route'
import { purgeExpired } from '@/server/services/cron'

export const GET = defineRoute({ auth: 'cron', handler: () => purgeExpired() })
