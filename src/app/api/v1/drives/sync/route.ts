// Purpose: POST /api/v1/drives/sync — the Sync button: sync every Drive the person can see (or one), now (OD-138 S2).
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { AppError } from '@/server/api/errors'
import { createLimiter } from '@/server/ratelimit'
import { requestSyncForUser } from '@/server/services/sync-control'
import { writeAudit } from '@/server/audit'
import { MSG } from '@/lib/messages'

// The syncs started in after() run inside this invocation.
export const maxDuration = 300

const Body = z.object({ driveId: z.string().uuid().optional() })
/** Three presses a minute per person; each Drive also keeps a 20 s gap (sync-control FORCE_MIN_GAP_MS). */
const syncButtonLimit = createLimiter('rl:sync', 3, 60)

export const POST = defineRoute({
  auth: 'session',
  body: Body,
  handler: async ({ actor, body }) => {
    if (!(await syncButtonLimit.limit(actor.user.id)).success) throw new AppError('RATE_LIMITED', MSG.syncThrottled, undefined, { 'Retry-After': '60' })
    const result = await requestSyncForUser(actor.user, body, { force: true })
    if (result.started.length > 0) await writeAudit('drive.sync', String(result.started.length), actor.user.id)
    return result
  },
})
