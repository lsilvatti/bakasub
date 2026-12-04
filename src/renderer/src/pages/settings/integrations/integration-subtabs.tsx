import { useTranslation } from 'react-i18next'
import { cn } from '@renderer/lib/utils'

export type IntegrationSubtabId = 'jellyfin' | 'bazarr' | 'sonarr' | 'radarr'

const SUBTABS: readonly { id: IntegrationSubtabId; name: string }[] = [
  { id: 'jellyfin', name: 'Jellyfin' },
  { id: 'bazarr', name: 'Bazarr' },
  { id: 'sonarr', name: 'Sonarr' },
  { id: 'radarr', name: 'Radarr' }
]

/** Sub-tab bar inside Settings → Integrations. */
export function IntegrationSubtabs({
  active,
  connected,
  onSelect
}: {
  active: IntegrationSubtabId
  connected: Partial<Record<IntegrationSubtabId, boolean>>
  onSelect: (id: IntegrationSubtabId) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      role="tablist"
      aria-label={t('settings.tabs.integrations')}
      className="flex flex-wrap items-center gap-1.5 border-b pb-3.5"
    >
      {SUBTABS.map((tab) => {
        const isActive = tab.id === active
        const isConnected = !!connected[tab.id]
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onSelect(tab.id)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border border-transparent px-3 text-[13px] font-medium transition-colors',
              isActive
                ? 'bg-primary-soft text-primary'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {isConnected ? (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
            ) : null}
            <span>{tab.name}</span>
            {isConnected ? (
              <>
                {' '}
                <span className="sr-only">({t('settings.integrations.connectedLabel')})</span>
              </>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
