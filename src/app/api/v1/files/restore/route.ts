// Purpose: POST /api/v1/files/restore — undo a Delete by restoring files from Google's trash.
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { restoreFiles } from '@/server/services/file-ops'

const Body = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) })

export const POST = defineRoute({ auth: 'session', role: 'editor', body: Body, handler: ({ actor, body }) => restoreFiles(actor.user, body.ids) })
