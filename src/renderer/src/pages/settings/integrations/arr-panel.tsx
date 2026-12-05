import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IntegrationNotifyAttempt } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import {
  useArrFolders,
  useArrTags,
  useArrTest,
  useIntegrationLastAttempt,
  type ArrFoldersDraft,
  type ArrIntegrationId
} from '@renderer/data/integrations'
import { useSettings } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { isWebApp } from '@renderer/lib/runtime'
import { cn } from '@renderer/lib/utils'
import { SettingRow } from '../setting-row'
import { ArrLanguageSection } from './arr-language-section'
import { useArrLanguageDraft } from './use-arr-language-draft'
import { formatAttemptTime } from './attempt-format'
import {
  AttemptFailedNotice,
  BakaSubFoldersColumn,
  IntegrationConnectionSection,
  IntegrationFormFooter,
  IntegrationTestFeedback
} from './integration-parts'
import { PathMappingSection } from './path-mapping-section'
import { useIntegrationActions, useIntegrationDraft } from './use-integration-form'

const SERVICE_META: Record<ArrIntegrationId, { name: string; defaultFromPlaceholder: string }> = {
  sonarr: { name: 'Sonarr', defaultFromPlaceholder: '/data/tv' },
  radarr: { name: 'Radarr', defaultFromPlaceholder: '/data/movies' }
}

/** Shared settings panel for Sonarr and Radarr (API v3 test, root folders, service → BakaSub mapping). */
export function ArrPanel({
  id,
  onConnectedChange
}: {
  id: ArrIntegrationId
  onConnectedChange?: (connected: boolean) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const web = isWebApp()
  const switchId = useId()
  const { name: serviceName, defaultFromPlaceholder } = SERVICE_META[id]

  const [keySeq, setKeySeq] = useState(0)
  const draft = useIntegrationDraft(id)
  const settingsQuery = useSettings()
  const testMutation = useArrTest(id)
  const lastAttemptQuery = useIntegrationLastAttempt(id)

  const favoriteLangs = settingsQuery.data?.['translation.targetLangs'] ?? []
  const globalDefaultLang = settingsQuery.data?.['translation.defaultTargetLang'] ?? null
  const settingsLoaded = settingsQuery.isSuccess
  const langDraft = useArrLanguageDraft({
    data: draft.data,
    favoriteLangs,
    settingsLoaded
  })

  const canQueryFolders = Boolean(
    draft.data?.enabled &&
    (draft.canQueryRemote || (draft.connectionDirty && draft.connectionTested))
  )
  const folderDraft: ArrFoldersDraft | undefined = draft.connectionDirty
    ? {
        ...(draft.urlDirty && draft.urlCheck.ok ? { url: draft.urlCheck.normalized } : {}),
        ...(draft.keyDirty ? { apiKey: draft.trimmedKey, keySig: String(keySeq) } : {})
      }
    : undefined
  const foldersQuery = useArrFolders(id, canQueryFolders, folderDraft)
  const tagsQuery = useArrTags(id, canQueryFolders, folderDraft)

  const actions = useIntegrationActions({
    id,
    draft,
    testMutation,
    remoteConnected: foldersQuery.isSuccess && !testMutation.isError,
    extraDirty: langDraft.dirty,
    buildExtraPatch: langDraft.buildPatch,
    onAfterSave: langDraft.onAfterSave,
    onDiscardExtra: langDraft.discard,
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

  const testSuccessText = testMutation.isSuccess
    ? t('settings.integrations.arr.connected', {
        appName: testMutation.data.appName || serviceName,
        version: testMutation.data.version
      })
    : null

  return (
    <div className="grid gap-5">
      <form onSubmit={(e) => void actions.handleSave(e)} className="grid gap-5">
        <SettingRow
          htmlFor={switchId}
          label={t(`settings.integrations.${id}.enable`)}
          description={t(`settings.integrations.${id}.enableHint`)}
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
              ? t(`settings.integrations.${id}.urlPlaceholderServer`)
              : t(`settings.integrations.${id}.urlPlaceholderDesktop`)
          }
          hasKey={data.hasKey}
          keyPlaceholder={t(`settings.integrations.${id}.keyPlaceholder`)}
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
          onKeyChange={(value) => {
            setKeySeq((n) => n + 1)
            actions.handleKeyChange(value)
          }}
          onStartReplaceKey={actions.handleStartReplaceKey}
          onCancelReplaceKey={actions.handleCancelReplaceKey}
          onRemoveKey={actions.handleRemoveKey}
          onTest={() => void actions.handleTest()}
        />

        <PathMappingSection
          title={t('settings.integrations.mapping.title')}
          description={t('settings.integrations.mapping.description', { service: serviceName })}
          disabled={actions.disabled || actions.isSaving}
          comparison={
            /* Borderless muted comparison surface aligned with Service → BakaSub columns. */
            <div className="grid gap-3 rounded-md bg-muted/55 px-3.5 py-3 sm:grid-cols-2 sm:gap-4">
              <div className="grid min-w-0 content-start gap-1.5">
                <span className="text-xs font-semibold text-foreground">
                  {t('settings.integrations.arr.rootFolders', { service: serviceName })}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {t('settings.integrations.mapping.remoteLibrariesSub')}
                </span>
                <ArrRootFoldersList
                  id={id}
                  canQuery={canQueryFolders}
                  foldersQuery={foldersQuery}
                  suppressError={testMutation.isError}
                />
              </div>
              <BakaSubFoldersColumn
                web={web}
                className="border-t pt-2.5 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4"
              />
            </div>
          }
          fromLabel={t('settings.integrations.mapping.inService', { service: serviceName })}
          toLabel={t('settings.integrations.mapping.inBakaSub')}
          fromPlaceholder={defaultFromPlaceholder}
          toPlaceholder={
            web
              ? t('settings.integrations.mapping.placeholderFromServer')
              : t('settings.integrations.mapping.placeholderFromDesktop')
          }
          rows={draft.shownMappings}
          rowErrors={draft.rowErrors}
          errorLabels={{
            incomplete: t('settings.integrations.mapping.error.incomplete'),
            invalidFrom: t('settings.integrations.mapping.error.invalidService', {
              service: serviceName
            }),
            invalidTo: t('settings.integrations.mapping.error.invalidFrom'),
            duplicateFrom: t('settings.integrations.mapping.error.duplicateService', {
              service: serviceName
            })
          }}
          onChangeRow={actions.handleChangeMapping}
          onAddRow={actions.handleAddMapping}
          onRemoveRow={actions.handleRemoveMapping}
        />

        <ArrLanguageSection
          id={id}
          serviceName={serviceName}
          disabled={actions.disabled}
          isSaving={actions.isSaving}
          favoriteLangs={favoriteLangs}
          globalDefaultLang={globalDefaultLang}
          settingsLoaded={settingsLoaded}
          canQueryTags={canQueryFolders}
          tagsQuery={tagsQuery}
          suppressTagError={testMutation.isError}
          draft={langDraft}
          onMutate={actions.resetSaveError}
        />

        <IntegrationFormFooter
          dirty={draft.dirty || langDraft.dirty}
          disabled={actions.disabled}
          isSaving={actions.isSaving}
          canSave={actions.canSave}
          connectionReadyToSave={actions.connectionReadyToSave}
          saveError={actions.saveError}
          onDiscard={actions.handleDiscard}
        />
      </form>

      <section className={cn('grid gap-3 border-t pt-4', actions.disabled && 'opacity-50')}>
        <h3 className="text-sm font-semibold">
          {t(`settings.integrations.${id}.lastRescanTitle`)}
        </h3>
        <ArrLastAttemptStatus
          id={id}
          lang={i18n.language}
          attempt={lastAttemptQuery.data ?? null}
        />
      </section>
    </div>
  )
}

function ArrRootFoldersList({
  id,
  canQuery,
  foldersQuery,
  suppressError
}: {
  id: ArrIntegrationId
  canQuery: boolean
  foldersQuery: ReturnType<typeof useArrFolders>
  suppressError: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  if (!canQuery) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t(`settings.integrations.${id}.testToList`)}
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
          {t(`settings.integrations.${id}.testToList`)}
        </p>
      )
    }
    return <p className="mt-0.5 text-xs text-destructive">{errorMessage(foldersQuery.error)}</p>
  }
  const folders = foldersQuery.data ?? []
  if (folders.length === 0) {
    return (
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t(`settings.integrations.${id}.noFolders`)}
      </p>
    )
  }
  return (
    <ul className="mt-0.5 grid gap-1">
      {folders.map((folder) => (
        <li key={folder.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
          <code className="data break-all text-foreground">{folder.path}</code>
          {!folder.accessible ? (
            <span className="text-[11px] text-warning">
              ({t('settings.integrations.arr.inaccessible')})
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

function ArrLastAttemptStatus({
  id,
  lang,
  attempt
}: {
  id: ArrIntegrationId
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
        {t(`settings.integrations.${id}.sent`, { when, count: attempt.count })}
      </span>
    )
  }

  return (
    <span className="text-[13px] text-muted-foreground">
      {t(`settings.integrations.${id}.never`)}
    </span>
  )
}
