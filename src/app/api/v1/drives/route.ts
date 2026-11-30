// Purpose: GET /api/v1/drives — Drives the user can see, with storage and sync status; kicks a sync for stale ones (OD-138).
import { defineRoute } from '@/server/api/route'
import { listDrivesForUser } from '@/server/services/drives'
import { kickSync } from '@/server/services/sync-control'

// The sync kicked in after() runs inside this invocation.
export const maxDuration = 300

export const GET = defineRoute({
  auth: 'session',
  handler: async ({ actor }) => {
    const drives = await listDrivesForUser(actor.user)
    await kickSync(() => drives.map((d) => d.id)) // runs in after(); the list answers first
    return drives
  },
})
