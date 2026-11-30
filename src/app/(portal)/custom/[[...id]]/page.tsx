// Purpose: /custom (the caller's custom folders) and /custom/<id> (one custom folder, its files from every Drive) — OD-137 D1.
// The list, the folder's details and its first page of files are loaded here on the server (same data as the API), so the
// page has them on first paint like /team; any failure just means the client fetches as usual.
import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query"
import { CustomFolderList } from "@/components/custom-folders/CustomFolderList"
import { CustomFolderView } from "@/components/custom-folders/CustomFolderView"
import { notFound } from "next/navigation"
import { CUSTOM_PAGE_SIZE, customFolderKeys, DEFAULT_CUSTOM_SORT } from "@/components/custom-folders/keys"
import { getPageSession } from "@/server/page-session"
import { getCustomFolder, listCustomFolderItems, listCustomFolders } from "@/server/services/custom-folders"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Plain JSON of a service result, exactly as the API sends it (dates become strings). */
const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown // JSON round trip of our own service data

async function prefetch(id: string | null): Promise<QueryClient> {
  const qc = new QueryClient()
  try {
    const { user } = await getPageSession() // same lookup as the portal layout (React cache)
    if (!id) {
      qc.setQueryData(customFolderKeys.list, asJson(await listCustomFolders(user)))
      return qc
    }
    const [detail, first] = await Promise.all([
      getCustomFolder(user, id),
      listCustomFolderItems(user, id, { page: 1, limit: CUSTOM_PAGE_SIZE, sort: DEFAULT_CUSTOM_SORT.key, dir: DEFAULT_CUSTOM_SORT.dir }),
    ])
    qc.setQueryData(customFolderKeys.detail(id), asJson(detail))
    // Same shape as the client's infinite query: one page of { data, meta }.
    qc.setQueryData(customFolderKeys.items(id, DEFAULT_CUSTOM_SORT), { pages: [{ data: asJson(first.rows), meta: first.meta }], pageParams: [1] })
  } catch {
    // Render without prefetched data (not found, signed out, database down): the view fetches and shows the error.
  }
  return qc
}

export default async function CustomFolderPage({ params }: { params: Promise<{ id?: string[] }> }) {
  const { id: parts = [] } = await params
  if (parts.length > 1 || (parts[0] !== undefined && !UUID.test(parts[0]))) notFound()
  const id = parts[0] ?? null
  const queryClient = await prefetch(id)
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {id ? <CustomFolderView key={id} id={id} /> : <CustomFolderList />}
    </HydrationBoundary>
  )
}
