// Purpose: PATCH/DELETE /api/v1/share-links/:slug — change expiry or revoke (creator or admin).
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { revokeShareLink, updateShareLink, UpdateLinkSchema } from '@/server/services/share-links'

const Params = z.object({ slug: z.string().regex(/^[A-Za-z0-9_-]{21}$/) })

export const PATCH = defineRoute({ auth: 'session', params: Params, body: UpdateLinkSchema, handler: ({ actor, params, body }) => updateShareLink(actor.user, params.slug, body) })

export const DELETE = defineRoute({ auth: 'session', params: Params, handler: ({ actor, params }) => revokeShareLink(actor.user, params.slug) })
