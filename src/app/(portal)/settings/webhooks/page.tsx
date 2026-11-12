// Purpose: Settings → Webhooks (admin).
import { SettingsFrame } from "@/components/settings/SettingsFrame"
import { WebhooksScreen } from "@/components/settings/WebhooksScreen"

export default function WebhooksPage() {
  return (
    <SettingsFrame title="Webhooks">
      <WebhooksScreen />
    </SettingsFrame>
  )
}
