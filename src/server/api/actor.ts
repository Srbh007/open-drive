// Purpose: work out who is calling — an approved signed-in user or a valid API key (docs/architecture.md §6).
import 'server-only';
import { auth } from '@/server/auth';
import { users } from '@/server/db/schema';
import { apiKeyLimiter } from '@/server/ratelimit';
import { verifyApiKey, type ApiKeyRow, type KeyScope } from '@/server/services/api-keys';
import { log } from '@/server/log';
import { loadUserRow } from '@/server/user-cache';
export { forgetUser } from '@/server/user-cache';
import { AppError } from './errors';

export type UserRow = typeof users.$inferSelect;
export type Role = UserRow['role'];
export type UserActor = { kind: 'user'; user: UserRow };
export type KeyActor = { kind: 'key'; key: ApiKeyRow };
export type Actor = UserActor | KeyActor;

const ROLE_RANK: Record<Role, number> = { user: 0, admin: 1, owner: 2 };

export function hasRole(user: UserRow, min: Role): boolean {
  return ROLE_RANK[user.role] >= ROLE_RANK[min];
}

/** Reads the user row (10 s instance cache) so approval changes and suspensions apply within seconds. */
export async function requireSessionUser(): Promise<UserRow> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) throw new AppError('UNAUTHENTICATED', 'Sign in required');
  const user = await loadUserRow(userId);
  if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in required');
  if (user.status === 'suspended') throw new AppError('UNAUTHENTICATED', 'Account suspended');
  // Checked on every API call: a session issued before a password change or Google link no longer works.
  if (session?.user?.sv !== user.sessionVersion) throw new AppError('UNAUTHENTICATED', 'Session ended, please sign in again');
  if (user.status !== 'approved') throw new AppError('FORBIDDEN', 'Waiting for owner approval');
  return user;
}

export function bearerToken(req: Request): string | null {
  const header = req.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

/** Verifies the key and spends one unit of its per-minute budget; fails closed if the limiter is down. */
export async function requireKeyActor(req: Request, scope: KeyScope | undefined): Promise<KeyActor> {
  const raw = bearerToken(req);
  if (!raw) throw new AppError('UNAUTHENTICATED', 'API key required');
  const key = await verifyApiKey(raw);
  if (!key) throw new AppError('UNAUTHENTICATED', 'Invalid, revoked or expired API key');

  let limit;
  try {
    limit = await apiKeyLimiter(key.rateLimitPerMin).limit(key.id);
  } catch (err) {
    log.error('Rate limiter unavailable for API key', { keyId: key.id, err: String(err) });
    throw new AppError('UNAVAILABLE', 'Service busy, retry shortly', undefined, { 'Retry-After': '5' });
  }
  if (!limit.success) {
    const retryAfter = Math.max(1, Math.ceil((limit.reset - Date.now()) / 1000));
    throw new AppError('RATE_LIMITED', 'Too many requests for this API key', undefined, { 'Retry-After': String(retryAfter) });
  }

  if (scope && !key.scopes.includes(scope)) throw new AppError('FORBIDDEN', `This API key lacks the ${scope} scope`);
  return { kind: 'key', key };
}

/** A request with a Bearer header is always treated as a key call; otherwise the session decides. */
export async function resolveActor(req: Request, scope: KeyScope | undefined): Promise<Actor> {
  if (bearerToken(req)) return requireKeyActor(req, scope);
  return { kind: 'user', user: await requireSessionUser() };
}
