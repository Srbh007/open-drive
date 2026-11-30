// Purpose: Home "/" — prefetches the dashboard on the server (same data as GET /dashboard, same ['dashboard'] query
// key as the client) so the Drive tiles and Recent files are in the first HTML (LCP was a Recent row painted only after
// a client fetch), then renders the client Home body. No Suspense around it (docs/memory.md 2026-11-24).
import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query"
import { getPageSession } from "@/server/page-session"
import { dashboardFor } from "@/server/services/drives"
import { HomeClient } from "./home-client"

/** Any failure (signed out, database down) just means no prefetch: the client fetches the dashboard as before. */
async function prefetchHomeData(): Promise<QueryClient> {
  const qc = new QueryClient()
  try {
    const { user } = await getPageSession() // same lookup as the portal layout (React cache)
    const dashboard = await dashboardFor(user)
    qc.setQueryData(["dashboard"], JSON.parse(JSON.stringify(dashboard)) as unknown) // plain JSON of the service result, as the API returns it
  } catch {
    // Render without prefetched data.
  }
  return qc
}

export default async function HomePage() {
  const queryClient = await prefetchHomeData()
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <HomeClient />
    </HydrationBoundary>
  )
}
