// Purpose: Team — approve members, set roles and Drive access (owner and admins only).
// The teams and the people list are loaded here on the server (same data as GET /teams and GET /admin/users).
// TeamsPanel is small and is server-rendered with that data, so real content is in the first HTML (LCP) and does not
// grow after load (CLS). TeamTable (tabs, dialogs, selects) is the heavy part: it stays a client-only chunk so /team's
// first-load JS stays under the 200 KB budget (docs/performance.md); it is the last block on the page, so its arrival
// moves nothing.
import { QueryClient, dehydrate, HydrationBoundary } from "@tanstack/react-query"
import { TeamsPanel } from "@/components/admin/TeamsPanel"
import { SettingsFrame } from "@/components/settings/SettingsFrame"
import { hasRole } from "@/server/api/actor"
import { getPageSession } from "@/server/page-session"
import { listTeams } from "@/server/services/teams"
import { listUsers } from "@/server/services/users"
import { TeamTableSlot } from "./team-table-slot"

/** Any failure (signed out, not an admin, database down) just means no prefetch: the panels fetch as before. */
async function prefetchTeamData(): Promise<QueryClient> {
  const qc = new QueryClient()
  try {
    const { user } = await getPageSession() // same lookup as the portal layout (React cache)
    if (!hasRole(user, "admin")) return qc
    const [teams, users] = await Promise.all([listTeams(user), listUsers(user)])
    // Keys match TeamsPanel / TeamTable; plain JSON so dates look exactly as the API sends them.
    qc.setQueryData(["teams"], JSON.parse(JSON.stringify(teams)) as unknown) // plain JSON of the service result, as the API returns it
    qc.setQueryData(["admin-users"], JSON.parse(JSON.stringify(users)) as unknown) // same
  } catch {
    // Render without prefetched data.
  }
  return qc
}

export default async function TeamPage() {
  const queryClient = await prefetchTeamData()
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <SettingsFrame title="Team" need="admin" tabs={false}>
        <TeamsPanel />
        <TeamTableSlot />
      </SettingsFrame>
    </HydrationBoundary>
  )
}
