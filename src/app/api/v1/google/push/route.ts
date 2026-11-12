// Purpose: POST /api/v1/google/push — Google Drive change notification; acknowledge fast, sync that Drive after.
import { after } from 'next/server'
import { defineRoute } from '@/server/api/route'
import { handlePush } from '@/server/services/push'

export const maxDuration = 300

export const POST = defineRoute({
  auth: 'public',
  handler: async ({ req }) => {
    const driveId = await handlePush(req.headers)
    if (driveId) after(() => import('@/server/services/cron').then((m) => m.syncOneDrive(driveId)))
    return new Response(null, { status: 200 })
  },
})
