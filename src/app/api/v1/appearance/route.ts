// Purpose: GET/PUT /api/v1/appearance — the platform theme (prd F26). GET for any signed-in user, PUT admin only.
import { defineRoute } from '@/server/api/route'
import { AppearanceSchema, appearanceForEditor, saveAppearance } from '@/server/services/appearance'

export const GET = defineRoute({ auth: 'session', handler: () => appearanceForEditor() })

export const PUT = defineRoute({ auth: 'session', role: 'admin', body: AppearanceSchema, handler: ({ actor, body }) => saveAppearance(actor.user.id, body) })
