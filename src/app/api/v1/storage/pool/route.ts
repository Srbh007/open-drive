// Purpose: GET /api/v1/storage/pool — the caller's pool Drives, free space and the next round-robin Drive (OD-137).
import { defineRoute } from '@/server/api/route'
import { storagePool } from '@/server/services/placement'

export const GET = defineRoute({ auth: 'session', handler: ({ actor }) => storagePool(actor.user) })
