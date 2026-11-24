"use client"
// Purpose: Team — approve members, set roles and Drive access (owner and admins only).
// Both panels fetch their data after load (nothing to server-render), so they load as separate chunks after the
// frame paints: smaller first-load JS on /team (docs/performance.md). Each placeholder uses the same min height as
// the panel's own loading state (min-h-44 / min-h-80 in TeamsPanel / TeamTable), so nothing jumps when it arrives
// (CLS). The heights are written out here, not imported, so the panels stay out of this page's chunk.
import dynamic from "next/dynamic"
import { SettingsFrame } from "@/components/settings/SettingsFrame"
import { Skeleton } from "@/components/ui/skeleton"

const TeamsPanel = dynamic(() => import("@/components/admin/TeamsPanel").then((m) => m.TeamsPanel), {
  ssr: false,
  loading: () => <Skeleton className="mb-6 min-h-44 w-full" aria-busy="true" />,
})
const TeamTable = dynamic(() => import("@/components/admin/TeamTable").then((m) => m.TeamTable), {
  ssr: false,
  loading: () => <Skeleton className="min-h-80 w-full" aria-busy="true" />,
})

export default function TeamPage() {
  return (
    <SettingsFrame title="Team" need="admin" tabs={false}>
      <TeamsPanel />
      <TeamTable />
    </SettingsFrame>
  )
}
