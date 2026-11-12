// Purpose: Team — approve members, set roles and Drive access (owner and admins only).
import { TeamTable } from "@/components/admin/TeamTable"
import { SettingsFrame } from "@/components/settings/SettingsFrame"

export default function TeamPage() {
  return (
    <SettingsFrame title="Team" tabs={false}>
      <TeamTable />
    </SettingsFrame>
  )
}
