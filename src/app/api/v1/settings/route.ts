// Purpose: GET/PATCH /api/v1/settings — link defaults and upload limits (PATCH: admin only).
import { defineRoute } from '@/server/api/route'
import { getSettings, updateSettings, UpdateSettingsSchema } from '@/server/services/settings'

export const GET = defineRoute({ auth: 'session', handler: () => getSettings() })

export const PATCH = defineRoute({
  auth: 'session',
  role: 'admin',
  body: UpdateSettingsSchema,
  handler: ({ actor, body }) => updateSettings(actor.user.id, body),
})
