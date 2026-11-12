// Purpose: in-memory Postgres (PGlite) with the real migrations, for tests of SQL, access rules and services.
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import * as schema from '@/server/db/schema'

export type TestDb = ReturnType<typeof drizzle<typeof schema>>

/** Fresh database per call; migrations from /drizzle prove they apply to an empty Postgres. */
export async function createTestDb(): Promise<TestDb> {
  const client = new PGlite({ extensions: { pg_trgm } })
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: path.resolve(__dirname, '../../drizzle') })
  return db
}

/** Proxy so vi.mock('@/server/db') can be set up before the per-test database exists. */
export function lazyDb(get: () => TestDb): TestDb {
  return new Proxy({} as TestDb, {
    get(_target, prop) {
      const target = get() as unknown as Record<string | symbol, unknown> // forward every Drizzle method to the live instance
      const value = target[prop]
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value
    },
  })
}
