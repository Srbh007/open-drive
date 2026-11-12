// Purpose: GET /api/v1/cron/watch-renew — Vercel Cron (6 h): open or renew Google push channels per Drive.
import { defineRoute } from '@/server/api/route'
import { renewWatchChannels } from '@/server/services/push'

export const GET = defineRoute({ auth: 'cron', handler: () => renewWatchChannels() })
