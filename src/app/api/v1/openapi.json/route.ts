// Purpose: GET /api/v1/openapi.json — the EG Automation contract (docs/openapi.yaml) as JSON.
import { openApiDocument } from '@/server/openapi'

export const dynamic = 'force-static'

export function GET(): Response {
  return Response.json(openApiDocument, { headers: { 'cache-control': 'public, max-age=300' } })
}
