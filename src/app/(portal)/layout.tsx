// Purpose: portal layout — every signed-in page sits inside the Windows 11 Explorer shell. The signed-in user and the
// Drive list are loaded here on the server and handed to TanStack Query, so the shell has them on first paint.
// The upload queue lives here too, so uploads survive moving between pages.
import { ReactNode } from "react"
import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query"
import { Toaster } from "@/components/ui/sonner"
import { Providers } from "@/components/Providers"
import { ExplorerShell } from "@/components/explorer/ExplorerShell"
import { UploadsProvider } from "@/components/upload/UploadsProvider"
import { UploadDock } from "@/components/upload/UploadDock"
import { SHELL_QUERY_KEYS } from "@/lib/shell-query-keys"
import { getPageSession } from "@/server/page-session"
import { listDrivesForUser } from "@/server/services/drives"
import { kickSync } from "@/server/services/sync-control"
import { currentUser } from "@/server/services/users"

/** Same data as GET /me and GET /drives. Any failure (signed out, database down) just means no prefetch: the client fetches as before. */
async function prefetchShellData(): Promise<QueryClient> {
  const qc = new QueryClient()
  try {
    const { user, signIn } = await getPageSession()
    // With the sign-in info, as GET /me sends it: PasswordForm needs signedInWithGoogle (owner decision D4).
    const [me, drives] = await Promise.all([currentUser(user, signIn), listDrivesForUser(user)])
    // The API sends JSON, so dates and other values must take the same round trip to look identical on the client.
    qc.setQueryData(SHELL_QUERY_KEYS.me, JSON.parse(JSON.stringify(me)) as unknown) // plain JSON of the service result, as the API returns it
    qc.setQueryData(SHELL_QUERY_KEYS.drives, JSON.parse(JSON.stringify(drives)) as unknown) // same
    // The shell's Drive list comes from here, not GET /drives, so the first page load must kick the sync itself (OD-138 S1).
    // kickSync runs after the response and never throws; the try keeps a surprise from costing the prefetch.
    try {
      void kickSync(async () => drives.map((d) => d.id))
    } catch {
      // Sync kicks are best effort.
    }
  } catch {
    // Render without prefetched data.
  }
  return qc
}

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const queryClient = await prefetchShellData()
  return (
    <Providers>
      <HydrationBoundary state={dehydrate(queryClient)}>
        {/* No Suspense boundary here: the shell and the page then arrive in the first HTML instead of a hidden
            chunk React reveals later (that reveal was the 2.4–3 s LCP render delay). The root layout is
            force-dynamic, so usePathname/useSearchParams render on the server without a boundary. */}
        {/* One upload queue for every portal page (OD-138): leaving /upload keeps uploads running and listed.
            It starts empty on the server and the client, so it is hydration-safe. */}
        <UploadsProvider>
          <ExplorerShell>{children}</ExplorerShell>
          <UploadDock />
        </UploadsProvider>
      </HydrationBoundary>
      <Toaster />
    </Providers>
  )
}
