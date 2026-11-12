// Purpose: build the company-standard JSON response { success, data, error, meta }.
import 'server-only';
import type { ErrorCode } from './errors';

export type PageMeta = { page: number; limit: number; total: number };

export type ApiSuccess<T> = { success: true; data: T; error: null; meta: PageMeta | Record<string, unknown> | null };
export type ApiFailure = { success: false; data: null; error: { code: ErrorCode; message: string }; meta: null };

const PAGED = Symbol('paged');

export type Paged<T> = { [PAGED]: true; rows: T[]; meta: PageMeta };

/** Mark a handler result as a paginated list so the meta block is filled. */
export function paged<T>(rows: T[], meta: PageMeta): Paged<T> {
  return { [PAGED]: true, rows, meta };
}

export function isPaged(value: unknown): value is Paged<unknown> {
  return typeof value === 'object' && value !== null && PAGED in value;
}

export function ok<T>(data: T, status = 200, headers?: HeadersInit): Response {
  const body: ApiSuccess<unknown> = isPaged(data)
    ? { success: true, data: data.rows, error: null, meta: data.meta }
    : { success: true, data, error: null, meta: null };
  return Response.json(body, { status, headers });
}

export function fail(code: ErrorCode, message: string, status: number, headers?: HeadersInit): Response {
  const body: ApiFailure = { success: false, data: null, error: { code, message }, meta: null };
  return Response.json(body, { status, headers });
}
