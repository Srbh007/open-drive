// Purpose: POST /api/v1/uploads/plan — choose a Drive and folder for each file of an upload and reserve the space (OD-137).
import { defineRoute } from '@/server/api/route'
import { planUpload, UploadPlanSchema } from '@/server/services/placement'

// Big trees create many folders in Google; MAX_PLAN_DIRECTORIES keeps a plan inside this limit.
export const maxDuration = 300

export const POST = defineRoute({ auth: 'session', body: UploadPlanSchema, status: 201, handler: ({ actor, body }) => planUpload(actor.user, body) })
