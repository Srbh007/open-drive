// Purpose: DELETE /api/v1/uploads/plan/:placementId — give back the space still reserved by the caller's own upload plan (OD-137).
import { z } from 'zod'
import { defineRoute } from '@/server/api/route'
import { cancelPlan } from '@/server/services/placement'

export const DELETE = defineRoute({
  auth: 'session',
  params: z.object({ placementId: z.string().uuid() }),
  handler: ({ actor, params }) => cancelPlan(actor.user, params.placementId),
})
