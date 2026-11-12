// Purpose: the only place the browser calls the Open Drive API; unwraps { success, data, error, meta }.

export type PageMeta = { page: number; limit: number; total: number }

export class ApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

type Envelope<T> = { success: true; data: T; meta: PageMeta | null } | { success: false; error: { code: string; message: string } }

type Query = Record<string, string | number | boolean | null | undefined>

function withQuery(path: string, query?: Query): string {
  if (!query) return path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const qs = params.toString()
  return qs ? `${path}${path.includes('?') ? '&' : '?'}${qs}` : path
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<{ data: T; meta: PageMeta | null }> {
  const res = await fetch(withQuery(path, query), {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  })
  let json: Envelope<T> | null = null
  try {
    json = (await res.json()) as Envelope<T> // every v1 JSON route returns the envelope
  } catch {
    throw new ApiError('NETWORK', 'The server sent an unexpected response. Try again.', res.status)
  }
  if (!json.success) throw new ApiError(json.error.code, json.error.message, res.status)
  return { data: json.data, meta: json.meta }
}

export const api = {
  get: async <T>(path: string, query?: Query) => (await request<T>('GET', path, undefined, query)).data,
  page: async <T>(path: string, query?: Query): Promise<{ data: T[]; meta: PageMeta }> => {
    const { data, meta } = await request<T[]>('GET', path, undefined, query)
    if (!meta) throw new ApiError('NETWORK', 'The server sent a list without paging information.', 500)
    return { data, meta }
  },
  post: async <T>(path: string, body: unknown = {}) => (await request<T>('POST', path, body)).data,
  put: async <T>(path: string, body: unknown) => (await request<T>('PUT', path, body)).data,
  patch: async <T>(path: string, body: unknown) => (await request<T>('PATCH', path, body)).data,
  del: async <T>(path: string) => (await request<T>('DELETE', path)).data,
}

/** User-facing text for an error: the server's message, or a generic "what to do" line. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  return 'Something went wrong. Check your connection and try again.'
}
