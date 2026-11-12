// Purpose: Settings → Appearance (prd F26): personal Light/Dark/System for everyone, platform theme for admins.
import { SettingsFrame } from "@/components/settings/SettingsFrame"
import { AppearanceScreen } from "@/components/settings/AppearanceScreen"

export default function AppearancePage() {
  return (
    <SettingsFrame title="Settings" adminOnly={false}>
      <AppearanceScreen />
    </SettingsFrame>
  )
}
