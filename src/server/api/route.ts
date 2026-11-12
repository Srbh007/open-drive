// Purpose: the one wrapper every API route uses — validate, resolve the caller, run the service, shape the response.
import 'server-only';
import { after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { z, ZodError, type ZodType } from 'zod';
import { env } from '@/env';
import { db } from '@/server/db';
import { apiKeys, apiRequestLog } from '@/server/db/schema';
import { log } from '@/server/log';
import { clientIp } from '@/server/link-access';
import { eq } from 'drizzle-orm';
import type { KeyScope } from '@/server/services/api-keys';
import { AppError } from './errors';
import { withRequestCache } from '@/server/request-cache';
import { fail, ok } from './response';
import { hasRole, requireKeyActor, requireSessionUser, resolveActor, type Actor, type KeyActor, type Role, type UserActor } from './actor';

export type AuthMode = 'session' | 'key' | 'either' | 'public' | 'cron';

type ActorFor<A extends AuthMode> = A extends 'session' ? UserActor : A extends 'key' ? KeyActor : A extends 'either' ? Actor : null;

type RouteContext = { params: Promise<Record<string, string | string[]>> };

export type HandlerInput<A extends AuthMode, P, Q, B> = {
  req: Request;
  actor: ActorFor<A>;
  params: P;
  query: Q;
  body: B;
};

type RouteDef<A extends AuthMode, P, Q, B, R> = {
  auth: A;
  /** Scope an API key needs; required for 'key' and 'either'. */
  scope?: KeyScope;
  /** Minimum role for session users. */
  role?: Role;
  params?: ZodType<P>;
  query?: ZodType<Q>;
  body?: ZodType<B>;
  status?: number;
  handler: (input: HandlerInput<A, P, Q, B>) => Promise<R> | R;
};

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UUID_SEGMENT = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;

/** Route template for logs: ids replaced, query dropped, so logs never hold secrets or ids. */
export function routeTemplate(url: string): string {
  return new URL(url).pathname.replace(UUID_SEGMENT, '/:id');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Session cookies are SameSite=Lax; this Origin check closes the remaining CSRF gap on mutations.
function assertSameOrigin(req: Request): void {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(env.NEXT_PUBLIC_APP_URL).origin) {
    throw new AppError('FORBIDDEN', 'Cross-site request blocked');
  }
}

async function authorize<A extends AuthMode>(req: Request, def: { auth: A; scope?: KeyScope; role?: Role }): Promise<ActorFor<A>> {
  let actor: Actor | null = null;
  if (def.auth === 'cron') {
    const header = req.headers.get('authorization') ?? '';
    if (!safeEqual(header, `Bearer ${env.CRON_SECRET}`)) throw new AppError('UNAUTHENTICATED', 'Cron secret required');
  } else if (def.auth === 'session') {
    actor = { kind: 'user', user: await requireSessionUser() };
  } else if (def.auth === 'key') {
    actor = await requireKeyActor(req, def.scope);
  } else if (def.auth === 'either') {
    actor = await resolveActor(req, def.scope);
  }
  if (actor?.kind === 'user') {
    if (def.role && !hasRole(actor.user, def.role)) throw new AppError('FORBIDDEN', 'You do not have permission for this action');
    if (MUTATING.has(req.method)) assertSameOrigin(req);
  }
  return actor as ActorFor<A>; // narrowed by the auth-mode branches above
}

async function readInputs<P, Q, B>(req: Request, ctx: RouteContext, def: { params?: ZodType<P>; query?: ZodType<Q>; body?: ZodType<B> }) {
  const rawParams = await ctx.params;
  const params = def.params ? def.params.parse(rawParams) : (rawParams as P); // no schema: route has no params
  const query = def.query ? def.query.parse(Object.fromEntries(new URL(req.url).searchParams)) : (undefined as Q);
  let body = undefined as B;
  if (def.body) {
    const json: unknown = await req.json().catch(() => {
      throw new AppError('VALIDATION', 'Request body must be JSON');
    });
    body = def.body.parse(json);
  }
  return { params, query, body };
}

function logKeyCall(req: Request, actor: Actor | null, status: number, startedAt: number): void {
  if (actor?.kind !== 'key') return;
  const keyId = actor.key.id;
  const lastUsed = actor.key.lastUsedAt;
  after(async () => {
    try {
      await db.insert(apiRequestLog).values({
        apiKeyId: keyId,
        method: req.method,
        route: routeTemplate(req.url),
        status,
        durationMs: Date.now() - startedAt,
        ip: clientIp(req),
      });
      // Throttled so a busy key does not write its row on every call.
      if (!lastUsed || Date.now() - lastUsed.getTime() > 60_000) {
        await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyId));
      }
    } catch (err) {
      log.error('Failed to write API request log', { err: String(err) });
    }
  });
}

/** Map any thrown value to an error response, logging unexpected ones with a request id. */
export function toErrorResponse(err: unknown, asText = false): Response {
  if (err instanceof ZodError) {
    const message = err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    return asText ? new Response(message, { status: 400 }) : fail('VALIDATION', message, 400);
  }
  if (err instanceof AppError) {
    return asText
      ? new Response(err.message, { status: err.status, headers: { 'content-type': 'text/plain; charset=utf-8', ...err.headers } })
      : fail(err.code, err.message, err.status, err.headers);
  }
  if (err instanceof DOMException && err.name === 'AbortError') return new Response(null, { status: 499 });
  const requestId = crypto.randomUUID();
  log.error('Unhandled route error', { requestId, err: err instanceof Error ? err.stack : String(err) });
  const message = `Something went wrong. Reference ${requestId}`;
  return asText ? new Response(message, { status: 500 }) : fail('INTERNAL', message, 500);
}

/** JSON route: returns the standard envelope. */
export function defineRoute<A extends AuthMode, P = Record<string, never>, Q = undefined, B = undefined, R = unknown>(def: RouteDef<A, P, Q, B, R>) {
  return (req: Request, ctx: RouteContext): Promise<Response> => withRequestCache(async () => {
    const startedAt = Date.now();
    let actor: Actor | null = null;
    let response: Response;
    try {
      actor = await authorize(req, def);
      const inputs = await readInputs(req, ctx, def);
      const result = await def.handler({ req, actor: actor as ActorFor<A>, ...inputs }); // actor typed by authorize
      response = result instanceof Response ? result : ok(result, def.status ?? 200);
    } catch (err) {
      response = toErrorResponse(err);
    }
    logKeyCall(req, actor, response.status, startedAt);
    return response;
  });
}

/** Byte route (thumbnails, streams, downloads): handler returns a Response; errors are plain text. */
export function defineByteRoute<A extends AuthMode, P = Record<string, never>, Q = undefined>(def: Omit<RouteDef<A, P, Q, undefined, Response>, 'body' | 'status'>) {
  return (req: Request, ctx: RouteContext): Promise<Response> => withRequestCache(async () => {
    const startedAt = Date.now();
    let actor: Actor | null = null;
    let response: Response;
    try {
      actor = await authorize(req, def);
      const inputs = await readInputs(req, ctx, def);
      response = await def.handler({ req, actor: actor as ActorFor<A>, ...inputs, body: undefined }); // actor typed by authorize
    } catch (err) {
      response = toErrorResponse(err, true);
    }
    logKeyCall(req, actor, response.status, startedAt);
    return response;
  });
}

export const UuidParam = z.object({ id: z.string().uuid() });
