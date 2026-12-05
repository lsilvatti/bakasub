import { useState } from 'react'
import { ArrPanel } from './integrations/arr-panel'
import { BazarrPanel } from './integrations/bazarr-panel'
import { IntegrationSubtabs, type IntegrationSubtabId } from './integrations/integration-subtabs'
import { JellyfinPanel } from './integrations/jellyfin-panel'

const VALID_SUBTABS = new Set<IntegrationSubtabId>(['jellyfin', 'bazarr', 'sonarr', 'radarr'])

function resolveSubtab(raw: string | undefined): IntegrationSubtabId {
  return raw && VALID_SUBTABS.has(raw as IntegrationSubtabId)
    ? (raw as IntegrationSubtabId)
    : 'jellyfin'
}

export function IntegrationsSection({
  initialSubtab
}: {
  initialSubtab?: string
} = {}): React.JSX.Element {
  const [subtab, setSubtab] = useState<IntegrationSubtabId>(() => resolveSubtab(initialSubtab))
  const [prevInitial, setPrevInitial] = useState(initialSubtab)
  if (initialSubtab !== prevInitial) {
    setPrevInitial(initialSubtab)
    if (initialSubtab && VALID_SUBTABS.has(initialSubtab as IntegrationSubtabId)) {
      setSubtab(initialSubtab as IntegrationSubtabId)
    }
  }
  const [jellyfinConnected, setJellyfinConnected] = useState(false)
  const [bazarrConnected, setBazarrConnected] = useState(false)
  const [sonarrConnected, setSonarrConnected] = useState(false)
  const [radarrConnected, setRadarrConnected] = useState(false)

  return (
    <div className="grid gap-5">
      <IntegrationSubtabs
        active={subtab}
        connected={{
          jellyfin: jellyfinConnected,
          bazarr: bazarrConnected,
          sonarr: sonarrConnected,
          radarr: radarrConnected
        }}
        onSelect={setSubtab}
      />
      {subtab === 'jellyfin' ? <JellyfinPanel onConnectedChange={setJellyfinConnected} /> : null}
      {subtab === 'bazarr' ? <BazarrPanel onConnectedChange={setBazarrConnected} /> : null}
      {subtab === 'sonarr' ? <ArrPanel id="sonarr" onConnectedChange={setSonarrConnected} /> : null}
      {subtab === 'radarr' ? <ArrPanel id="radarr" onConnectedChange={setRadarrConnected} /> : null}
    </div>
  )
}
