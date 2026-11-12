// Purpose: Settings → API keys (admin).
import { SettingsFrame } from "@/components/settings/SettingsFrame"
import { ApiKeysScreen } from "@/components/settings/ApiKeysScreen"

export default function ApiKeysPage() {
  return (
    <SettingsFrame title="API keys">
      <ApiKeysScreen />
    </SettingsFrame>
  )
}
