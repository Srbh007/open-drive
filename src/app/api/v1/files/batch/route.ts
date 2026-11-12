// Purpose: POST /api/v1/files/batch — cut/paste moves and multi-delete in one call.
import { defineRoute } from '@/server/api/route'
import { BatchSchema, runBatch } from '@/server/services/file-ops'

export const POST = defineRoute({ auth: 'session', role: 'editor', body: BatchSchema, handler: ({ actor, body }) => runBatch(actor.user, body) })
