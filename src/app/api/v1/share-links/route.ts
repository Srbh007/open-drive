// Purpose: GET/POST /api/v1/share-links — list or create /s, /i and /r (public raw) links.
import { defineRoute } from '@/server/api/route'
import { createShareLink, CreateLinkSchema, listShareLinks } from '@/server/services/share-links'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => listShareLinks(actor.user) })

export const POST = defineRoute({ auth: 'session', role: 'editor', body: CreateLinkSchema, handler: ({ actor, body }) => createShareLink(actor.user, body) })
