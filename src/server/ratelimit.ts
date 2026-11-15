// Purpose: rate limits for public routes and per-API-key budgets — fixed windows in Postgres (OD-130), over-limit keys refused from memory.
import 'server-only';
import { sql } from 'drizzle-orm';
import { queryRows } from '@/server/db/rows';
import { MEMORY_MAX_ENTRIES } from '@/server/ttl-cache';

export type LimitResult = { success: boolean; limit: number; remaining: number; reset: number }; // reset = ms epoch
export type Limiter = { limit(id: string): Promise<LimitResult> };

// Shared memory deny map: rate-limit key -> reset (ms epoch). An over-limit key is refused
// from memory until its window resets, so no DB call is made while denied.
const denyMap = new Map<string, number>();

// One limiter per distinct API-key budget, memoised so repeated budgets share the same object.
const apiKeyLimiters = new Map<number, Limiter>();

// Fixed-capacity write into the deny map: when the bound is hit, evict the oldest inserted key.
function rememberDeny(key: string, resetMs: number): void {
  if (!denyMap.has(key) && denyMap.size >= MEMORY_MAX_ENTRIES) {
    const oldest: string | undefined = denyMap.keys().next().value; // Map iterates in insertion order
    if (oldest !== undefined) denyMap.delete(oldest);
  }
  denyMap.set(key, resetMs);
}

function makeLimit(prefix: string, max: number, windowSeconds: number): Limiter['limit'] {
  return async (id: string): Promise<LimitResult> => {
    const key = `${prefix}:${id}`;
    const denied = denyMap.get(key);
    if (denied !== undefined) {
      if (denied > Date.now()) {
        // Still over the limit in this window: refuse from memory, no DB call.
        return { success: false, limit: max, remaining: 0, reset: denied };
      }
      denyMap.delete(key); // entry expired: the window has reset
    }
    const rows = await queryRows<{ count: number | string; reset_ms: number | string }>(sql`
      INSERT INTO rate_limits (key, count, reset_at)
      VALUES (${key}, 1, now() + make_interval(secs => ${windowSeconds}))
      ON CONFLICT (key) DO UPDATE SET
        count    = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
        reset_at = CASE WHEN rate_limits.reset_at <= now() THEN now() + make_interval(secs => ${windowSeconds}) ELSE rate_limits.reset_at END
      RETURNING count, (extract(epoch from reset_at) * 1000)::float8 AS reset_ms
    `);
    const row = rows[0];
    if (row === undefined) throw new Error('Rate limiter returned no row');
    const count = Number(row.count);
    const reset = Number(row.reset_ms);
    const success = count <= max;
    if (!success) rememberDeny(key, reset);
    return { success, limit: max, remaining: Math.max(0, max - count), reset };
  };
}

/** Fixed window of `windowSeconds` allowing `max` hits per id, stored in Postgres under `${prefix}:${id}`. */
export function createLimiter(prefix: string, max: number, windowSeconds: number): Limiter {
  return { limit: makeLimit(prefix, max, windowSeconds) };
}

export const linkPageLimit = createLimiter('rl:link-page', 60, 60);
export const imageLimit = createLimiter('rl:image', 300, 60);
export const uploadLimit = createLimiter('rl:upload', 30, 60);
export const unlockLimit = createLimiter('rl:unlock', 10, 600);
export const rawLinkLimit = createLimiter('rl:raw', 300, 60);

/** One limiter per distinct budget (memoised in a Map), key prefix `rl:key:${perMinute}`, 60 s window. */
export function apiKeyLimiter(perMinute: number): Limiter {
  const cached = apiKeyLimiters.get(perMinute);
  if (cached !== undefined) return cached;
  const limiter = createLimiter(`rl:key:${perMinute}`, perMinute, 60);
  apiKeyLimiters.set(perMinute, limiter);
  return limiter;
}

/** Test helper: empties every limiter's memory deny cache. */
export function clearLimiterMemory(): void {
  denyMap.clear();
}
