import { useId, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { IntegrationNotifyAttempt } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { errorMessage } from '@renderer/i18n/error-message'
import { cn } from '@renderer/lib/utils'
import { useVolumeListing } from '@renderer/web/volumes'
import { IntegrationKeyField } from './integration-key-field'
import { formatAttemptTime, shortAttemptReasonKey } from './attempt-format'

/** Mounted only on the server web UI so desktop tests/runs never touch `/api/fs/list`. */
export function ServerRootsList(): React.JSX.Element {
  const { t } = useTranslation()
  const listing = useVolumeListing(null, 'none')
  if (listing.isPending) {
    return (
      <p className="text-xs text-muted-foreground">{t('settings.integrations.loadingFolders')}</p>
    )
  }
  if (listing.isError) {
    return <p className="text-xs text-destructive">{errorMessage(listing.error)}</p>
  }
  const roots = listing.data?.entries ?? []
  if (roots.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {t('settings.integrations.mapping.noServerRoots')}
      </p>
    )
  }
  return (
    <ul className="mt-0.5 grid gap-1">
      {roots.map((entry) => (
        <li key={entry.path} className="min-w-0 text-xs">
          <code className="data break-all text-foreground">{entry.path}</code>
        </li>
      ))}
    </ul>
  )
}

/** Borderless column showing BakaSub's mounted server roots (web) or local desktop folders. */
export function BakaSubFoldersColumn({
  web,
  className
}: {
  web: boolean
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', className)}>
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
  )
}

/** Borderless muted display of mounted server volumes for integrations without remote folder lists. */
export function ServerRootsBox(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="grid min-w-0 content-start gap-1.5 rounded-md bg-muted/55 px-3.5 py-3">
      <span className="text-xs font-semibold text-foreground">
        {t('settings.integrations.mapping.inBakaSub')}
      </span>
      <span className="text-[11px] text-muted-foreground">
        {t('settings.integrations.mapping.serverRoots')}
      </span>
      <ServerRootsList />
    </div>
  )
}

export function IntegrationConnectionSection({
  disabled,
  isSaving,
  isRemovingKey,
  isTesting,
  canTest,
  shownUrl,
  urlInvalid,
  urlPlaceholder,
  hasKey,
  keyPlaceholder,
  keyDraft,
  editingKey,
  clearKeyError,
  testStatus,
  onUrlChange,
  onKeyChange,
  onStartReplaceKey,
  onCancelReplaceKey,
  onRemoveKey,
  onTest
}: {
  disabled: boolean
  isSaving: boolean
  isRemovingKey: boolean
  isTesting: boolean
  canTest: boolean
  shownUrl: string
  urlInvalid: boolean
  urlPlaceholder: string
  hasKey: boolean
  keyPlaceholder: string
  keyDraft: string
  editingKey: boolean
  clearKeyError: unknown
  testStatus: ReactNode
  onUrlChange: (value: string) => void
  onKeyChange: (value: string) => void
  onStartReplaceKey: () => void
  onCancelReplaceKey: () => void
  onRemoveKey: () => void
  onTest: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const urlId = useId()
  const urlErrorId = useId()

  return (
    <section className={cn('grid gap-3 border-t pt-4', disabled && 'opacity-50')}>
      <div className="grid gap-1.5">
        <label htmlFor={urlId} className="text-[13px] font-medium">
          {t('settings.integrations.url.label')}
        </label>
        <Input
          id={urlId}
          type="url"
          className="data text-[13px]"
          spellCheck={false}
          autoComplete="off"
          disabled={disabled || isSaving}
          value={shownUrl}
          placeholder={urlPlaceholder}
          aria-invalid={urlInvalid || undefined}
          aria-describedby={urlInvalid ? urlErrorId : undefined}
          onChange={(e) => onUrlChange(e.target.value)}
        />
        {urlInvalid ? (
          <p id={urlErrorId} role="alert" className="text-xs text-destructive">
            {t('settings.integrations.url.invalid')}
          </p>
        ) : null}
      </div>

      <IntegrationKeyField
        present={hasKey}
        disabled={disabled}
        placeholder={keyPlaceholder}
        value={keyDraft}
        editing={editingKey}
        busy={isSaving || isRemovingKey}
        error={clearKeyError}
        onChange={onKeyChange}
        onStartReplace={onStartReplaceKey}
        onCancelReplace={onCancelReplaceKey}
        onRemove={onRemoveKey}
      />

      <div className="flex flex-wrap items-center gap-3 pt-0.5">
        <Button variant="outline" disabled={!canTest} onClick={onTest}>
          {isTesting ? (
            <>
              <Loader2 aria-hidden className="animate-spin" />
              {t('settings.integrations.test.testing')}
            </>
          ) : (
            t('settings.integrations.test.button')
          )}
        </Button>
        {testStatus}
      </div>
    </section>
  )
}

export function IntegrationTestFeedback({
  enabled,
  hasKey,
  isSuccess,
  isError,
  error,
  successText
}: {
  enabled: boolean
  hasKey: boolean
  isSuccess: boolean
  isError: boolean
  error: unknown
  successText: string | null
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (!enabled) return null
  if (!hasKey) {
    return (
      <span className="text-[13px] text-muted-foreground">
        {t('settings.integrations.test.missingKeyHint')}
      </span>
    )
  }
  if (isSuccess && successText) {
    return (
      <span role="status" className="flex items-start gap-1.5 text-[13px] text-success">
        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{successText}</span>
      </span>
    )
  }
  if (isError) {
    return (
      <span role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive">
        <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{errorMessage(error)}</span>
      </span>
    )
  }
  return null
}

export function IntegrationFormFooter({
  dirty,
  disabled,
  isSaving,
  canSave,
  connectionReadyToSave,
  saveError,
  onDiscard
}: {
  dirty: boolean
  disabled: boolean
  isSaving: boolean
  canSave: boolean
  connectionReadyToSave: boolean
  saveError: unknown
  onDiscard: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="grid gap-2 border-t pt-4">
      {saveError ? (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(saveError)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {dirty ? (
          <span
            className={cn(
              'mr-auto text-xs',
              connectionReadyToSave ? 'text-warning' : 'text-muted-foreground'
            )}
          >
            {connectionReadyToSave
              ? t('settings.integrations.unsaved')
              : t('settings.integrations.testToSave')}
          </span>
        ) : null}
        {dirty ? (
          <Button type="button" variant="ghost" disabled={disabled || isSaving} onClick={onDiscard}>
            {t('settings.integrations.discard')}
          </Button>
        ) : null}
        <Button type="submit" variant="default" disabled={!canSave}>
          {isSaving ? t('settings.integrations.saving') : t('actions.save')}
        </Button>
      </div>
    </div>
  )
}

export function AttemptFailedNotice({
  lang,
  attempt
}: {
  lang: string
  attempt: IntegrationNotifyAttempt
}): React.JSX.Element {
  const { t } = useTranslation()
  const when = formatAttemptTime(attempt.at, lang, t('settings.integrations.refresh.todayAt'))
  const reasonKey = shortAttemptReasonKey(attempt.error)
  const reason = reasonKey
    ? t(`settings.integrations.refresh.reasons.${reasonKey}`)
    : t('settings.integrations.refresh.reasons.unknown')
  return (
    <span role="alert" className="flex items-start gap-1.5 text-[13px] text-warning">
      <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        {t('settings.integrations.refresh.failed', { when, count: attempt.count, reason })}
      </span>
    </span>
  )
}
