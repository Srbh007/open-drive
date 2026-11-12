// Purpose: run raw SQL (recursive CTEs) and get plain rows from any Drizzle Postgres driver.
import 'server-only';
import type { SQL } from 'drizzle-orm';
import { db } from './index';

// postgres-js returns an array, PGlite (tests) returns { rows }; normalise both.
export async function queryRows<T>(query: SQL): Promise<T[]> {
  const result: unknown = await db.execute(query);
  if (Array.isArray(result)) return result as T[]; // driver returns the row array itself
  return (result as { rows: T[] }).rows; // PGlite result shape
}
