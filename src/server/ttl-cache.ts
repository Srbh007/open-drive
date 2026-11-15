// Purpose: TTL store (OD-130, replaces Upstash) — process memory as the hot layer over Postgres `cache_entries`,
// with single-flight loads. A delete reaches other server instances' memory only when their entry expires.
import 'server-only';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { cacheEntries, rateLimits } from '@/server/db/schema';
import { log } from '@/server/log';

/** Maximum number of entries kept in the in-memory cache layer. */
export const MEMORY_MAX_ENTRIES = 1000;

const memoryCache = new Map<string, { value: string; expiresAt: number }>();
const pendingLoads = new Map<string, Promise<string>>();

/**
 * Stores a value in the memory cache with the given absolute expiration time.
 * Evicts the oldest inserted key when the cache is full and this is a new key,
 * matching the contract's "first key of the Map" eviction order.
 */
function putMemory(key: string, value: string, expiresAt: number): void {
  if (!memoryCache.has(key) && memoryCache.size >= MEMORY_MAX_ENTRIES) {
    const firstKey = memoryCache.keys().next().value;
    if (firstKey !== undefined) {
      memoryCache.delete(firstKey);
    }
  }
  memoryCache.set(key, { value, expiresAt });
}

// Why: drizzle's DrizzleQueryError message contains query params (the encrypted token),
// which must never reach logs (rules.md).
function dbErrorMessage(err: unknown): string {
  if (err instanceof Error && err.cause instanceof Error) {
    return err.cause.message;
  }
  return err instanceof Error ? err.name : 'unknown error';
}

/**
 * Reads a value from memory first; on miss (or expired memory entry) checks Postgres.
 * A Postgres hit is copied back into memory so repeated reads stay fast.
 *
 * Why: token lookup is latency-sensitive and must survive server restart.
 */
export async function cacheGet(key: string): Promise<string | null> {
  const cached = memoryCache.get(key);
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.value;
    }
    memoryCache.delete(key);
  }

  try {
    const [row] = await db
      .select({ value: cacheEntries.value, expiresAt: cacheEntries.expiresAt })
      .from(cacheEntries)
      .where(and(eq(cacheEntries.key, key), gt(cacheEntries.expiresAt, sql`now()`)))
      .limit(1);

    if (!row) return null;

    putMemory(key, row.value, row.expiresAt.getTime());
    return row.value;
  } catch (err) {
    log.warn('TTL cache read failed', { err: dbErrorMessage(err) });
    return null;
  }
}

/**
 * Writes a value to memory and upserts Postgres with a SQL-computed expiration.
 * ttlSeconds must be a positive finite number.
 *
 * Why: token cache writes should never crash the request; Postgres failures are warnings only.
 */
export async function cacheSet(key: string, value: string, ttlSeconds: number): Promise<void> {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new Error('ttlSeconds must be > 0')

  putMemory(key, value, Date.now() + ttlSeconds * 1000);

  try {
    await db
      .insert(cacheEntries)
      .values({
        key,
        value,
        expiresAt: sql`now() + make_interval(secs => ${ttlSeconds})`,
      })
      .onConflictDoUpdate({
        target: cacheEntries.key,
        set: {
          value,
          expiresAt: sql`now() + make_interval(secs => ${ttlSeconds})`,
        },
      });
  } catch (err) {
    log.warn('TTL cache write failed', { err: dbErrorMessage(err) });
  }
}

/**
 * Removes a key from the memory cache and Postgres.
 *
 * Why: callers such as disconnect/invalid_grant need the token fully invalidated,
 * but a failed DB delete is only a warning and must not abort the calling request.
 */
export async function cacheDelete(key: string): Promise<void> {
  memoryCache.delete(key);
  try {
    await db.delete(cacheEntries).where(eq(cacheEntries.key, key));
  } catch (err) {
    log.warn('TTL cache delete failed', { err: dbErrorMessage(err) });
  }
}

/**
 * Memory fast path, then checks for an in-flight load; otherwise runs a single-flight
 * lookup (`cacheGet` then `load()`) once per key. The result is stored with cacheSet;
 * rejections propagate to all waiters.
 *
 * Why: Google token refresh is expensive and must not be triggered by a thundering herd.
 */
export async function cacheGetOrLoad(
  key: string,
  load: () => Promise<{ value: string; ttlSeconds: number }>,
): Promise<string> {
  const mem = memoryCache.get(key);
  if (mem) {
    if (mem.expiresAt > Date.now()) {
      return mem.value;
    }
    memoryCache.delete(key);
  }

  const existing = pendingLoads.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const cached = await cacheGet(key);
    if (cached !== null) return cached;

    const r = await load();
    await cacheSet(key, r.value, r.ttlSeconds);
    return r.value;
  })();

  pendingLoads.set(key, promise);

  try {
    return await promise;
  } finally {
    if (pendingLoads.get(key) === promise) {
      pendingLoads.delete(key);
    }
  }
}

/**
 * Deletes expired rows from both TTL tables and returns the deleted counts.
 *
 * Why: the daily cleanup cron uses this to keep the UNLOGGED tables from growing.
 */
export async function purgeExpiredStore(): Promise<{ cacheEntries: number; rateLimits: number }> {
  const expiredCacheEntries = await db
    .delete(cacheEntries)
    .where(lt(cacheEntries.expiresAt, sql`now()`))
    .returning({ key: cacheEntries.key });

  const expiredRateLimits = await db
    .delete(rateLimits)
    .where(lt(rateLimits.resetAt, sql`now()`))
    .returning({ key: rateLimits.key });

  return {
    cacheEntries: expiredCacheEntries.length,
    rateLimits: expiredRateLimits.length,
  };
}

/**
 * Empties the in-memory cache and pending-load map.
 *
 * Why: tests need a deterministic cold-cache state without restarting the process.
 */
export function clearMemoryCache(): void {
  memoryCache.clear();
  pendingLoads.clear();
}
