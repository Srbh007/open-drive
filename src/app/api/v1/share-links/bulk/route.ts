// Purpose: POST /api/v1/share-links/bulk — links for many selected files in one click (prd F25).
import { defineRoute } from '@/server/api/route'
import { BulkLinkSchema, createShareLinksBulk } from '@/server/services/share-links'

export const POST = defineRoute({ auth: 'session', role: 'editor', body: BulkLinkSchema, handler: ({ actor, body }) => createShareLinksBulk(actor.user, body) })
