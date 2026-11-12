// Purpose: POST /api/v1/folders/:id/social-setup — create Inbox/Ready/Published/AI Generated inside a folder (admin).
import { defineRoute, UuidParam } from '@/server/api/route'
import { setupSocialFolders } from '@/server/services/social'

export const POST = defineRoute({
  auth: 'session',
  role: 'admin',
  params: UuidParam,
  status: 201,
  handler: ({ actor, params }) => setupSocialFolders(actor.user, params.id),
})
