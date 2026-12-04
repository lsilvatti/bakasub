import { useId } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { IntegrationNotifyAttempt } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import {
  useBazarrStatus,
  useBazarrTest,
  useIntegrationLastAttempt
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
  ServerRootsBox
} from './integration-parts'
import { PathMappingSection } from './path-mapping-section'
import { useIntegrationActions, useIntegrationDraft } from './use-integration-form'

export function BazarrPanel({
  onConnectedChange
}: {
  onConnectedChange?: (connected: boolean) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const web = isWebApp()
  const switchId = useId()

  const draft = useIntegrationDraft('bazarr')
  const testMutation = useBazarrTest()
  const statusQuery = useBazarrStatus(draft.canQueryRemote)
  const lastAttemptQuery = useIntegrationLastAttempt('bazarr')

  const actions = useIntegrationActions({
    id: 'bazarr',
    draft,
    testMutation,
    remoteConnected: statusQuery.isSuccess && !testMutation.isError,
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

  const testedInfo = testMutation.isSuccess
    ? testMutation.data
    : !draft.connectionDirty &&
        !testMutation.isError &&
        draft.canQueryRemote &&
        statusQuery.isSuccess
      ? statusQuery.data
      : null
  const showEmbeddedSubsWarning = Boolean(data.enabled && testedInfo?.embeddedSubs === 'disabled')

  const testSuccessText = testMutation.isSuccess
    ? t('settings.integrations.bazarr.connected', { version: testMutation.data.version })
    : null

  return (
    <div className="grid gap-5">
      <form onSubmit={(e) => void actions.handleSave(e)} className="grid gap-5">
        <SettingRow
          htmlFor={switchId}
          label={t('settings.integrations.bazarr.enable')}
          description={t('settings.integrations.bazarr.enableHint')}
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
              ? t('settings.integrations.bazarr.urlPlaceholderServer')
              : t('settings.integrations.bazarr.urlPlaceholderDesktop')
          }
          hasKey={data.hasKey}
          keyPlaceholder={t('settings.integrations.bazarr.keyPlaceholder')}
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

        {showEmbeddedSubsWarning ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2 text-[13px] text-warning"
          >
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
            <div className="grid gap-0.5">
              <span className="font-medium">
                {t('settings.integrations.bazarr.embeddedSubsTitle')}
              </span>
              <span>{t('settings.integrations.bazarr.embeddedSubsWarning')}</span>
            </div>
          </div>
        ) : null}

        <PathMappingSection
          title={t('settings.integrations.mapping.title')}
          description={t('settings.integrations.bazarr.mappingDescription')}
          disabled={actions.disabled || actions.isSaving}
          comparison={web ? <ServerRootsBox /> : undefined}
          fromLabel={t('settings.integrations.bazarr.inBazarr')}
          toLabel={t('settings.integrations.mapping.inBakaSub')}
          fromPlaceholder={t('settings.integrations.bazarr.placeholderFrom')}
          toPlaceholder={
            web
              ? t('settings.integrations.mapping.placeholderFromServer')
              : t('settings.integrations.mapping.placeholderFromDesktop')
          }
          rows={draft.shownMappings}
          rowErrors={draft.rowErrors}
          errorLabels={{
            incomplete: t('settings.integrations.mapping.error.incomplete'),
            invalidFrom: t('settings.integrations.mapping.error.invalidBazarr'),
            invalidTo: t('settings.integrations.mapping.error.invalidFrom'),
            duplicateFrom: t('settings.integrations.mapping.error.duplicateBazarr')
          }}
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
        <h3 className="text-sm font-semibold">{t('settings.integrations.bazarr.lastScanTitle')}</h3>
        <BazarrLastAttemptStatus lang={i18n.language} attempt={lastAttemptQuery.data ?? null} />
      </section>
    </div>
  )
}

function BazarrLastAttemptStatus({
  lang,
  attempt
}: {
  lang: string
  attempt: IntegrationNotifyAttempt | null
}): React.JSX.Element {
  const { t } = useTranslation()

  if (attempt) {
    if (!attempt.ok) {
      return <AttemptFailedNotice lang={lang} attempt={attempt} />
    }
    const when = formatAttemptTime(attempt.at, lang, t('settings.integrations.refresh.todayAt'))
    return (
      <span className="text-[13px] text-muted-foreground">
        {t('settings.integrations.bazarr.sent', { when, count: attempt.count })}
      </span>
    )
  }

  return (
    <span className="text-[13px] text-muted-foreground">
      {t('settings.integrations.bazarr.never')}
    </span>
  )
}
