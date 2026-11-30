// Purpose: GET /api/v1/drives/connect/callback — Google redirects here; save the Drive and return to Settings.
import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { completeDriveConnect } from '@/server/services/drives'
import { requestSync } from '@/server/services/sync-control'
import { log } from '@/server/log'

// The first scan, kicked in after(), runs inside this invocation.
export const maxDuration = 300

const Query = z.object({ code: z.string().max(2000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() })

function sameState(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export const GET = defineRoute({
  auth: 'session',
 
  query: Query,
  handler: async ({ req, actor, query }) => {
    const back = (status: string) => NextResponse.redirect(new URL('/settings?drive=' + status, req.url))
    if (query.error || !query.code || !query.state) return back('cancelled')
    const store = await cookies()
    const saved = store.get('drive_connect_state')?.value
    const verifier = store.get('drive_connect_verifier')?.value
    store.delete('drive_connect_state')
    store.delete('drive_connect_verifier')
    if (!saved || !verifier || !sameState(saved, query.state)) return back('error')
    try {
      const driveId = await completeDriveConnect(query.code, verifier, actor.user)
      try {
        // OD-138: the first scan starts now (in after()), not on a cron that Hobby does not run.
        await requestSync([driveId], { force: true })
      } catch (err) {
        // The Drive is connected; a failed kick only delays the scan until the next page load.
        log.error('Starting the first scan failed', { driveId, err: err instanceof Error ? err.message : String(err) })
      }
      return back('connected')
    } catch (err) {
      log.error('Drive connect failed', { err: err instanceof Error ? err.message : String(err) })
      return back('error')
    }
  },
})
