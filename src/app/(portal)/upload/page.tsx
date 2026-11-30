// Purpose: /upload — prefetches the storage pool on the server (same data as GET /storage/pool) so the mode default and
// the free-space line are in the first HTML (LCP was the pool line, painted only after a client fetch), then renders the
// client upload screen. No Suspense around it (docs/memory.md 2026-11-24).
import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query"
import { STORAGE_POOL_KEY } from "@/components/upload/keys"
import { getPageSession } from "@/server/page-session"
import { storagePool } from "@/server/services/placement"
import { UploadClient } from "./upload-client"

/** Any failure (signed out, database or Google down) just means no prefetch: the screen fetches the pool as before. */
async function prefetchUploadData(): Promise<QueryClient> {
  const qc = new QueryClient()
  try {
    const { user } = await getPageSession() // same lookup as the portal layout (React cache)
    const pool = await storagePool(user)
    qc.setQueryData(STORAGE_POOL_KEY, JSON.parse(JSON.stringify(pool)) as unknown) // plain JSON of the service result, as the API returns it
  } catch {
    // Render without prefetched data.
  }
  return qc
}

export default async function UploadPage() {
  const queryClient = await prefetchUploadData()
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UploadClient />
    </HydrationBoundary>
  )
}
