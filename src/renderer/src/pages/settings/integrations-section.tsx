import { useState } from 'react'
import { IntegrationSubtabs, type IntegrationSubtabId } from './integrations/integration-subtabs'
import { JellyfinPanel } from './integrations/jellyfin-panel'

export function IntegrationsSection(): React.JSX.Element {
  const [subtab, setSubtab] = useState<IntegrationSubtabId>('jellyfin')
  const [jellyfinConnected, setJellyfinConnected] = useState(false)

  return (
    <div className="grid gap-5">
      <IntegrationSubtabs
        active={subtab}
        connected={{ jellyfin: jellyfinConnected }}
        onSelect={setSubtab}
      />
      {subtab === 'jellyfin' ? <JellyfinPanel onConnectedChange={setJellyfinConnected} /> : null}
    </div>
  )
}
