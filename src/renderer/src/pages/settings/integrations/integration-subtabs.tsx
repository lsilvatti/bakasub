import { useTranslation } from 'react-i18next'
import { cn } from '@renderer/lib/utils'

export type IntegrationSubtabId = 'jellyfin' | 'bazarr' | 'sonarr' | 'radarr'

const SUBTABS: readonly { id: IntegrationSubtabId; name: string; available: boolean }[] = [
  { id: 'jellyfin', name: 'Jellyfin', available: true },
  { id: 'bazarr', name: 'Bazarr', available: true },
  { id: 'sonarr', name: 'Sonarr', available: false },
  { id: 'radarr', name: 'Radarr', available: false }
]

/** Sub-tab bar inside Settings → Integrations (Jellyfin and Bazarr active; Sonarr/Radarr coming in later epics). */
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
            disabled={!tab.available}
            aria-disabled={!tab.available || undefined}
            title={!tab.available ? t('settings.integrations.comingSoon') : undefined}
            onClick={() => tab.available && onSelect(tab.id)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-md border border-transparent px-3 text-[13px] font-medium transition-colors',
              isActive
                ? 'bg-primary-soft text-primary'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              'disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-muted-foreground'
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
            {!tab.available ? (
              <span className="text-[11px] font-normal text-muted-foreground">
                {t('settings.integrations.soon')}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
