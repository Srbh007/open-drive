// Purpose: serve docs/openapi.json (the EG Automation contract) from one source file.
import 'server-only'
import spec from '../../docs/openapi.json'

export const openApiDocument = spec
