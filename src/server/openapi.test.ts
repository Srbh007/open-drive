// @vitest-environment node
// Purpose: the OpenAPI contract and the route files must not drift apart (rules.md rule 16).
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import spec from '../../docs/openapi.json'

const APP = path.resolve(__dirname, '../app')

function routeFile(apiPath: string): string {
  const segments = apiPath.split('/').filter(Boolean).map((s) => s.replace(/^\{(token|filename|userId|placementId)\}$/, '[$1]').replace(/^\{[a-zA-Z]+\}$/, '[id]'))
  if (segments[0] === 'd') return path.join(APP, 'd', '[token]', '[filename]', 'route.ts')
  return path.join(APP, ...segments, 'route.ts')
}

describe('OpenAPI contract', () => {
  for (const [apiPath, methods] of Object.entries(spec.paths)) {
    it(`${apiPath} is implemented with the documented methods`, () => {
      const file = routeFile(apiPath)
      expect(existsSync(file), file).toBe(true)
      const source = readFileSync(file, 'utf8')
      for (const method of Object.keys(methods)) expect(source, `${method.toUpperCase()} ${apiPath}`).toMatch(new RegExp(`export const ${method.toUpperCase()}(?![A-Z])`))
    })
  }
})
