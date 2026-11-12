// Purpose: GET /api/v1/cron/sync — Vercel Cron (5 min): incremental sync of every active Drive, oldest first.
import { defineRoute } from '@/server/api/route'
import { syncAllDrives } from '@/server/services/cron'

export const maxDuration = 300

export const GET = defineRoute({ auth: 'cron', handler: () => syncAllDrives(240_000) })
