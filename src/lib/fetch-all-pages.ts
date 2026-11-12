// Purpose: loads every page of a paged list so large folders still show fully.
import { api } from '@/lib/api-client'

const PAGE_LIMIT = 100 // the API maximum
const MAX_PAGES = 100

export async function fetchAllPages<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T[]> {
  const all: T[] = []
  let page = 1
  while (page <= MAX_PAGES) {
    const { data, meta } = await api.page<T>(path, { ...query, page, limit: PAGE_LIMIT })
    all.push(...data)
    if (data.length === 0) break
    if (page * PAGE_LIMIT >= meta.total) break
    page += 1
  }
  return all
}
