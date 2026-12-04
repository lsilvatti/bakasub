import { useId, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { IntegrationNotifyAttempt } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import {
  useIntegrationLastAttempt,
  useJellyfinFolders,
  useJellyfinRefresh,
  useJellyfinTest
} from '@renderer/data/integrations'
import { errorMessage } from '@renderer/i18n/error-message'
import { isWebApp } from '@renderer/lib/runtime'
import { cn } from '@renderer/lib/utils'
import { SettingRow } from '../setting-row'
import { formatAttemptTime } from './attempt-format'
import {
  AttemptFailedNotice,
  IntegrationConnectionSection,
  IntegrationFormFooter,
  IntegrationTestFeedback,
  ServerRootsList
} from './integration-parts'
import { PathMappingSection } from './path-mapping-section'
import { useIntegrationActions, useIntegrationDraft } from './use-integration-form'

type ManualRefreshState = { at: string; ok: true } | { at: string; ok: false; error: unknown }

export function JellyfinPanel({
  notice,
  onConnectedChange
}: {
  notice?: ReactNode
  onConnectedChange?: (connected: boolean) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const web = isWebApp()
  const switchId = useId()

  const draft = useIntegrationDraft('jellyfin')
  const testMutation = useJellyfinTest()
  const refreshMutation = useJellyfinRefresh()
  const lastAttemptQuery = useIntegrationLastAttempt('jellyfin')
  const foldersQuery = useJellyfinFolders(draft.canQueryRemote)

  const [manualRefresh, setManualRefresh] = useState<ManualRefreshState | null>(null)
  const [pendingRefresh, setPendingRefresh] = useState(false)
  const refreshRunningRef = useRef(false)
  const isRefreshing = refreshMutation.isPending || pendingRefresh

  const actions = useIntegrationActions({
    id: 'jellyfin',
    draft,
    testMutation,
    remoteConnected: foldersQuery.isSuccess,
    extraBusy: isRefreshing,
    onConnectedChange
  })

  if (draft.integration.isPending) {
    return (
      <p className="py-4 text-sm text-muted-foreground">{t('settings.integrations.loading')}</p>
    )
  }

  const data = draft.data
  if (draft.integration.isError || !data) {
    return (
      <div role="alert" className="grid gap-3 py-2">
        <p className="text-sm text-destructive">{errorMessage(draft.integration.error)}</p>
        <div>
          <Button size="sm" onClick={() => void draft.integration.refetch()}>
            {t('actions.retry')}
          </Button>
        </div>
      </div>
    )
  }

  const canRefresh =
    data.enabled &&
    data.hasKey &&
    data.url.trim() !== '' &&
    !draft.connectionDirty &&
    draft.urlCheck.ok &&
    !isRefreshing &&
    !actions.isSaving &&
    !actions.isTesting &&
    !actions.isRemovingKey

  const handleRefresh = async (): Promise<void> => {
    if (!canRefresh || refreshRunningRef.current) return
    refreshRunningRef.current = true
    setPendingRefresh(true)
    try {
      await refreshMutation.mutateAsync()
      setManualRefresh({ at: new Date().toISOString(), ok: true })
    } catch (err) {
      setManualRefresh({ at: new Date().toISOString(), ok: false, error: err })
    } finally {
      refreshRunningRef.current = false
      setPendingRefresh(false)
    }
  }

  const testSuccessText = testMutation.isSuccess
    ? testMutation.data.serverName
      ? t('settings.integrations.jellyfin.connectedNamed', {
          serverName: testMutation.data.serverName,
          version: testMutation.data.version
        })
      : t('settings.integrations.jellyfin.connected', { version: testMutation.data.version })
    : null

  return (
    <div className="grid gap-5">
      <form onSubmit={(e) => void actions.handleSave(e)} className="grid gap-5">
        <SettingRow
          htmlFor={switchId}
          label={t('settings.integrations.jellyfin.enable')}
          description={t('settings.integrations.jellyfin.enableHint')}
        >
          <Switch id={switchId} checked={data.enabled} onCheckedChange={actions.handleToggle} />
        </SettingRow>

        <IntegrationConnectionSection
          disabled={actions.disabled}
          isSaving={actions.isSaving}
          isRemovingKey={actions.isRemovingKey}
          isTesting={actions.isTesting}
          canTest={actions.canTest}
          shownUrl={draft.shownUrl}
          urlInvalid={draft.urlInvalid}
          urlPlaceholder={
            web
              ? t('settings.integrations.jellyfin.urlPlaceholderServer')
              : t('settings.integrations.jellyfin.urlPlaceholderDesktop')
          }
          hasKey={data.hasKey}
          keyPlaceholder={t('settings.integrations.jellyfin.keyPlaceholder')}
          keyDraft={draft.keyDraft}
          editingKey={draft.editingKey}
          clearKeyError={actions.clearKeyError}
          testStatus={
            <IntegrationTestFeedback
              enabled={data.enabled}
              hasKey={draft.hasAnyKey}
              isSuccess={testMutation.isSuccess}
              isError={testMutation.isError}
              error={testMutation.error}
              successText={testSuccessText}
            />
          }
          onUrlChange={actions.handleUrlChange}
          onKeyChange={actions.handleKeyChange}
          onStartReplaceKey={actions.handleStartReplaceKey}
          onCancelReplaceKey={actions.handleCancelReplaceKey}
          onRemoveKey={actions.handleRemoveKey}
          onTest={() => void actions.handleTest()}
        />

        {notice}

        <PathMappingSection
          title={t('settings.integrations.mapping.title')}
          description={t('settings.integrations.mapping.description', { service: 'Jellyfin' })}
          disabled={actions.disabled || actions.isSaving}
          comparison={
            /* Borderless muted comparison surface (ui-guidelines: no nested bordered boxes). */
            <div className="grid gap-3 rounded-md bg-muted/55 px-3.5 py-3 sm:grid-cols-2 sm:gap-4">
              <div className="grid min-w-0 content-start gap-1.5">
                <span className="text-xs font-semibold text-foreground">
                  {t('settings.integrations.mapping.inBakaSub')}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {web
                    ? t('settings.integrations.mapping.serverRoots')
                    : t('settings.integrations.mapping.desktopFolders')}
                </span>
                {web ? (
                  <ServerRootsList />
                ) : (
                  <ul className="mt-0.5 grid gap-1">
                    <li className="text-xs text-muted-foreground">
                      {t('settings.integrations.mapping.desktopNote')}
                    </li>
                    <li className="text-xs">
                      <code className="data text-[11px] text-muted-foreground">
                        {t('settings.integrations.mapping.desktopExample')}
                      </code>
                    </li>
                  </ul>
                )}
              </div>
              <div className="grid min-w-0 content-start gap-1.5 border-t pt-2.5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
                <span className="text-xs font-semibold text-foreground">
                  {t('settings.integrations.mapping.remoteLibraries', { service: 'Jellyfin' })}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {t('settings.integrations.mapping.remoteLibrariesSub')}
                </span>
                <JellyfinLibrariesList
                  canQuery={draft.canQueryRemote}
                  foldersQuery={foldersQuery}
                  suppressError={testMutation.isError}
                />
              </div>
            </div>
          }
          fromLabel={t('settings.integrations.mapping.inBakaSub')}
          toLabel={t('settings.integrations.mapping.inService', { service: 'Jellyfin' })}
          fromPlaceholder={
            web
              ? t('settings.integrations.mapping.placeholderFromServer')
              : t('settings.integrations.mapping.placeholderFromDesktop')
          }
          toPlaceholder={t('settings.integrations.mapping.placeholderTo')}
          rows={draft.shownMappings}
          rowErrors={draft.rowErrors}
          onChangeRow={actions.handleChangeMapping}
          onAddRow={actions.handleAddMapping}
          onRemoveRow={actions.handleRemoveMapping}
        />

        <IntegrationFormFooter
          dirty={draft.dirty}
          disabled={actions.disabled}
          isSaving={actions.isSaving}
          canSave={actions.canSave}
          connectionReadyToSave={actions.connectionReadyToSave}
          saveError={actions.saveError}
          onDiscard={actions.handleDiscard}
        />
      </form>

      <section className={cn('grid gap-3 border-t pt-4', actions.disabled && 'opacity-50')}>
        <h3 className="text-sm font-semibold">{t('settings.integrations.refresh.title')}</h3>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <LastUpdateStatus
            lang={i18n.language}
            manualRefresh={manualRefresh}
            attempt={lastAttemptQuery.data ?? null}
          />
          <Button variant="outline" disabled={!canRefresh} onClick={() => void handleRefresh()}>
            <RefreshCw aria-hidden className={isRefreshing ? 'animate-spin' : ''} />
            {isRefreshing
              ? t('settings.integrations.refresh.refreshing')
              : t('settings.integrations.refresh.button')}
          </Button>
        </div>
      </section>
    </div>
  )
}

function JellyfinLibrariesList({
  canQuery,
  foldersQuery,
  suppressError
}: {
  canQuery: boolean
  foldersQuery: ReturnType<typeof useJellyfinFolders>
  suppressError: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  if (!canQuery) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t('settings.integrations.jellyfin.testToList')}
      </p>
    )
  }
  if (foldersQuery.isLoading) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t('settings.integrations.loadingFolders')}
      </p>
    )
  }
  if (foldersQuery.isError) {
    if (suppressError) {
      return (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t('settings.integrations.jellyfin.testToList')}
        </p>
      )
    }
    return <p className="mt-0.5 text-xs text-destructive">{errorMessage(foldersQuery.error)}</p>
  }
  const rows = (foldersQuery.data ?? []).flatMap((folder) =>
    folder.locations.map((location) => ({ name: folder.name, location }))
  )
  if (rows.length === 0) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t('settings.integrations.jellyfin.noLibraries')}
      </p>
    )
  }
  return (
    <ul className="mt-0.5 grid gap-1">
      {rows.map((row, idx) => (
        <li
          key={`${row.name}:${row.location}:${idx}`}
          className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs"
        >
          {row.name ? <span className="text-[11px] text-muted-foreground">{row.name}:</span> : null}
          <code className="data break-all text-foreground">{row.location}</code>
        </li>
      ))}
    </ul>
  )
}

function LastUpdateStatus({
  lang,
  manualRefresh,
  attempt
}: {
  lang: string
  manualRefresh: ManualRefreshState | null
  attempt: IntegrationNotifyAttempt | null
}): React.JSX.Element {
  const { t } = useTranslation()

  const manualAt = manualRefresh ? Date.parse(manualRefresh.at) : 0
  const attemptAt = attempt ? Date.parse(attempt.at) : 0
  const useManual = manualRefresh !== null && (attempt === null || manualAt >= attemptAt)

  if (useManual && manualRefresh) {
    if (manualRefresh.ok) {
      return (
        <span role="status" className="flex items-start gap-1.5 text-[13px] text-success">
          <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{t('settings.integrations.refresh.fullSuccess')}</span>
        </span>
      )
    }
    return (
      <span role="alert" className="flex items-start gap-1.5 text-[13px] text-warning">
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          {t('settings.integrations.refresh.fullFailed', {
            error: errorMessage(manualRefresh.error)
          })}
        </span>
      </span>
    )
  }

  if (attempt) {
    if (!attempt.ok) {
      return <AttemptFailedNotice lang={lang} attempt={attempt} />
    }
    const when = formatAttemptTime(attempt.at, lang, t('settings.integrations.refresh.todayAt'))
    return (
      <span className="text-[13px] text-muted-foreground">
        {t('settings.integrations.refresh.sent', { when, count: attempt.count })}
      </span>
    )
  }

  return (
    <span className="text-[13px] text-muted-foreground">
      {t('settings.integrations.refresh.never')}
    </span>
  )
}
