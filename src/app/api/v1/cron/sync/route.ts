// Purpose: GET /api/v1/cron/sync — sync every active Drive, oldest first; with ?drive=<id>, continue that Drive's scan (OD-138).
import { after } from 'next/server'
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { syncAllDrives } from '@/server/services/cron'
import { runSync } from '@/server/services/sync-control'

export const maxDuration = 300

const Query = z.object({ drive: z.string().uuid().optional() })

export const GET = defineRoute({
  auth: 'cron',
  query: Query,
  handler: async ({ query }) => {
    if (!query.drive) return syncAllDrives(240_000)
    const driveId = query.drive
    // Why: answer at once so the previous run's short-timeout request is accepted; the run itself happens in after().
    after(() => runSync(driveId)) // runSync never throws
    return { scheduled: driveId }
  },
})
