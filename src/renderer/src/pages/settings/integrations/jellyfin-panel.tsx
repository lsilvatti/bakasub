import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { IntegrationNotifyAttempt, PathMapping } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import { Input } from '@renderer/components/ui/input'
import {
  useClearIntegrationKey,
  useIntegration,
  useIntegrationLastAttempt,
  useJellyfinFolders,
  useJellyfinRefresh,
  useJellyfinTest,
  useSetIntegration
} from '@renderer/data/integrations'
import { errorMessage } from '@renderer/i18n/error-message'
import { isWebApp } from '@renderer/lib/runtime'
import { cn } from '@renderer/lib/utils'
import { useVolumeListing } from '@renderer/web/volumes'
import { SettingRow } from '../setting-row'
import { IntegrationKeyField } from './integration-key-field'
import { PathMappingSection } from './path-mapping-section'
import { normalizeClientUrl, sameMappings, validateMappingRows } from './validation'

type ManualRefreshState = { at: string; ok: true } | { at: string; ok: false; error: unknown }

function formatAttemptTime(iso: string, lang: string, todayLabel: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    const time = new Intl.DateTimeFormat(lang, { timeStyle: 'short' }).format(d)
    return todayLabel.replace('{{time}}', time)
  }
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(d)
}

type AttemptReasonKey = 'unreachable' | 'timeout' | 'auth' | 'http' | 'disabled' | 'unconfigured'

function shortAttemptReasonKey(code: string | undefined): AttemptReasonKey | null {
  switch (code) {
    case 'JELLYFIN_UNREACHABLE':
      return 'unreachable'
    case 'JELLYFIN_TIMEOUT':
      return 'timeout'
    case 'JELLYFIN_AUTH':
      return 'auth'
    case 'JELLYFIN_HTTP':
      return 'http'
    case 'JELLYFIN_DISABLED':
      return 'disabled'
    case 'JELLYFIN_UNCONFIGURED':
      return 'unconfigured'
    default:
      return null
  }
}

/** Mounted only on the server web UI so desktop tests/runs never touch `/api/fs/list`. */
function ServerRootsList(): React.JSX.Element {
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
  const urlId = useId()
  const urlErrorId = useId()

  const integration = useIntegration('jellyfin')
  const toggleMutation = useSetIntegration('jellyfin')
  const urlMutation = useSetIntegration('jellyfin')
  const keyMutation = useSetIntegration('jellyfin')
  const clearKeyMutation = useClearIntegrationKey('jellyfin')
  const mappingsMutation = useSetIntegration('jellyfin')
  const testMutation = useJellyfinTest()
  const refreshMutation = useJellyfinRefresh()
  const lastAttemptQuery = useIntegrationLastAttempt('jellyfin')

  const [draftUrl, setDraftUrl] = useState<string | null>(null)
  const [draftMappings, setDraftMappings] = useState<PathMapping[] | null>(null)
  const [validateMappings, setValidateMappings] = useState(false)
  const [manualRefresh, setManualRefresh] = useState<ManualRefreshState | null>(null)
  const [pendingTest, setPendingTest] = useState(false)
  const [pendingRefresh, setPendingRefresh] = useState(false)

  const urlCommitRef = useRef<{ url: string; promise: Promise<boolean> } | null>(null)
  const testRunningRef = useRef(false)
  const refreshRunningRef = useRef(false)

  const data = integration.data
  const shownUrl = draftUrl ?? data?.url ?? ''
  const urlCheck = normalizeClientUrl(shownUrl)
  const urlInvalid = !urlCheck.ok

  const canQueryRemote = Boolean(
    data?.enabled && data.hasKey && data.url.trim() !== '' && draftUrl === null && urlCheck.ok
  )
  const foldersQuery = useJellyfinFolders(canQueryRemote)

  const isConnected = Boolean(
    data?.enabled && data.hasKey && (testMutation.isSuccess || foldersQuery.isSuccess)
  )
  useEffect(() => {
    onConnectedChange?.(isConnected)
  }, [isConnected, onConnectedChange])

  if (integration.isPending) {
    return (
      <p className="py-4 text-sm text-muted-foreground">{t('settings.integrations.loading')}</p>
    )
  }

  if (integration.isError || !data) {
    return (
      <div role="alert" className="grid gap-3 py-2">
        <p className="text-sm text-destructive">{errorMessage(integration.error)}</p>
        <div>
          <Button size="sm" onClick={() => void integration.refetch()}>
            {t('actions.retry')}
          </Button>
        </div>
      </div>
    )
  }

  const disabled = !data.enabled
  const shownMappings = draftMappings ?? data.pathMappings
  const mappingCheck = validateMappingRows(shownMappings)
  const rowErrors = validateMappings ? mappingCheck.rowErrors : []

  const commitUrl = async (): Promise<boolean> => {
    if (draftUrl === null) {
      return urlCommitRef.current ? await urlCommitRef.current.promise : true
    }
    if (!urlCheck.ok) return false
    if (urlCommitRef.current?.url === urlCheck.normalized) {
      return urlCommitRef.current.promise
    }
    if (urlCheck.normalized === data.url) {
      setDraftUrl(null)
      return true
    }
    testMutation.reset()
    const targetUrl = urlCheck.normalized
    const entry: { url: string; promise: Promise<boolean> } = {
      url: targetUrl,
      promise: Promise.resolve(true)
    }
    entry.promise = (async () => {
      try {
        await urlMutation.mutateAsync({ url: targetUrl })
        setDraftUrl((cur) => {
          if (cur === null) return null
          const parsed = normalizeClientUrl(cur)
          return parsed.ok && parsed.normalized === targetUrl ? null : cur
        })
        return true
      } catch {
        return false
      } finally {
        if (urlCommitRef.current === entry) {
          urlCommitRef.current = null
        }
      }
    })()
    urlCommitRef.current = entry
    return entry.promise
  }

  const handleToggle = (enabled: boolean): void => {
    if (!enabled) {
      testMutation.reset()
      urlMutation.reset()
      mappingsMutation.reset()
    }
    toggleMutation.mutate({ enabled })
  }

  const handleSaveKey = async (apiKey: string): Promise<void> => {
    await commitUrl()
    testMutation.reset()
    await keyMutation.mutateAsync({ apiKey })
  }

  const handleRemoveKey = (): void => {
    testMutation.reset()
    clearKeyMutation.mutate()
  }

  const commitMappings = async (
    rowsToCommit: readonly PathMapping[] = shownMappings,
    forceValidate = true
  ): Promise<boolean> => {
    if (forceValidate) setValidateMappings(true)
    const check = validateMappingRows(rowsToCommit)
    if (!check.valid) return false
    if (sameMappings(check.savable, data.pathMappings)) {
      if (rowsToCommit.every((r) => r.from.trim() || r.to.trim())) {
        setDraftMappings(null)
        setValidateMappings(false)
      }
      return true
    }
    try {
      const saved = await mappingsMutation.mutateAsync({ pathMappings: check.savable })
      const emptyDrafts = rowsToCommit.filter((r) => !r.from.trim() && !r.to.trim())
      setDraftMappings(emptyDrafts.length > 0 ? [...saved.pathMappings, ...emptyDrafts] : null)
      setValidateMappings(false)
      return true
    } catch {
      return false
    }
  }

  const handleTest = async (): Promise<void> => {
    if (testRunningRef.current) return
    testRunningRef.current = true
    setPendingTest(true)
    try {
      const urlOk = await commitUrl()
      if (!urlOk) return
      await testMutation.mutateAsync().catch(() => undefined)
    } finally {
      testRunningRef.current = false
      setPendingTest(false)
    }
  }

  const handleRefresh = async (): Promise<void> => {
    if (refreshRunningRef.current) return
    refreshRunningRef.current = true
    setPendingRefresh(true)
    try {
      const urlOk = await commitUrl()
      if (!urlOk) return
      try {
        await refreshMutation.mutateAsync()
        setManualRefresh({ at: new Date().toISOString(), ok: true })
      } catch (err) {
        setManualRefresh({ at: new Date().toISOString(), ok: false, error: err })
      }
    } finally {
      refreshRunningRef.current = false
      setPendingRefresh(false)
    }
  }

  const handleAddMapping = (): void => {
    setValidateMappings(false)
    setDraftMappings([...shownMappings, { from: '', to: '' }])
  }

  const handleChangeMapping = (index: number, patch: Partial<PathMapping>): void => {
    mappingsMutation.reset()
    setDraftMappings(shownMappings.map((row, idx) => (idx === index ? { ...row, ...patch } : row)))
  }

  const handleRemoveMapping = (index: number): void => {
    const next = shownMappings.filter((_, idx) => idx !== index)
    setDraftMappings(next)
    setValidateMappings(false)
    mappingsMutation.reset()
    void commitMappings(next, false)
  }

  const isTesting = testMutation.isPending || pendingTest
  const isRefreshing = refreshMutation.isPending || pendingRefresh

  const canTest = data.enabled && data.hasKey && shownUrl.trim() !== '' && urlCheck.ok && !isTesting

  const canRefresh =
    data.enabled && data.hasKey && shownUrl.trim() !== '' && urlCheck.ok && !isRefreshing

  return (
    <div className="grid gap-5">
      <SettingRow
        htmlFor={switchId}
        label={t('settings.integrations.jellyfin.enable')}
        description={t('settings.integrations.jellyfin.enableHint')}
      >
        <Switch id={switchId} checked={data.enabled} onCheckedChange={handleToggle} />
      </SettingRow>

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
            disabled={disabled}
            value={shownUrl}
            placeholder={
              web
                ? t('settings.integrations.jellyfin.urlPlaceholderServer')
                : t('settings.integrations.jellyfin.urlPlaceholderDesktop')
            }
            aria-invalid={urlInvalid || urlMutation.isError || undefined}
            aria-describedby={urlInvalid || urlMutation.isError ? urlErrorId : undefined}
            onChange={(e) => {
              urlMutation.reset()
              setDraftUrl(e.target.value)
            }}
            onBlur={() => void commitUrl()}
            onKeyDown={(e) => e.key === 'Enter' && void commitUrl()}
          />
          {urlInvalid ? (
            <p id={urlErrorId} role="alert" className="text-xs text-destructive">
              {t('settings.integrations.url.invalid')}
            </p>
          ) : urlMutation.isError ? (
            <p id={urlErrorId} role="alert" className="text-xs text-destructive">
              {errorMessage(urlMutation.error)}
            </p>
          ) : null}
        </div>

        <IntegrationKeyField
          present={data.hasKey}
          disabled={disabled}
          placeholder={t('settings.integrations.jellyfin.keyPlaceholder')}
          saving={keyMutation.isPending || clearKeyMutation.isPending}
          error={keyMutation.error ?? clearKeyMutation.error}
          onSave={handleSaveKey}
          onRemove={handleRemoveKey}
        />

        <div className="flex flex-wrap items-center gap-3 pt-0.5">
          <Button variant="default" disabled={!canTest} onClick={() => void handleTest()}>
            {isTesting ? (
              <>
                <Loader2 aria-hidden className="animate-spin" />
                {t('settings.integrations.test.testing')}
              </>
            ) : (
              t('settings.integrations.test.button')
            )}
          </Button>
          <TestStatus enabled={data.enabled} hasKey={data.hasKey} testMutation={testMutation} />
        </div>
      </section>

      {notice}

      <PathMappingSection
        title={t('settings.integrations.mapping.title')}
        description={t('settings.integrations.mapping.description', { service: 'Jellyfin' })}
        disabled={disabled}
        localSubtitle={
          web
            ? t('settings.integrations.mapping.serverRoots')
            : t('settings.integrations.mapping.desktopFolders')
        }
        localContent={
          web ? (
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
          )
        }
        remoteTitle={t('settings.integrations.mapping.remoteLibraries', { service: 'Jellyfin' })}
        remoteSubtitle={t('settings.integrations.mapping.remoteLibrariesSub')}
        remoteContent={
          <JellyfinLibrariesList
            canQuery={canQueryRemote}
            foldersQuery={foldersQuery}
            suppressError={testMutation.isError}
          />
        }
        fromLabel={t('settings.integrations.mapping.inBakaSub')}
        toLabel={t('settings.integrations.mapping.inService', { service: 'Jellyfin' })}
        fromPlaceholder={
          web
            ? t('settings.integrations.mapping.placeholderFromServer')
            : t('settings.integrations.mapping.placeholderFromDesktop')
        }
        toPlaceholder={t('settings.integrations.mapping.placeholderTo')}
        rows={shownMappings}
        rowErrors={rowErrors}
        saveError={mappingsMutation.isError ? errorMessage(mappingsMutation.error) : null}
        onChangeRow={handleChangeMapping}
        onCommit={() => void commitMappings()}
        onAddRow={handleAddMapping}
        onRemoveRow={handleRemoveMapping}
      />

      <section className={cn('grid gap-3 border-t pt-4', disabled && 'opacity-50')}>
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

function TestStatus({
  enabled,
  hasKey,
  testMutation
}: {
  enabled: boolean
  hasKey: boolean
  testMutation: ReturnType<typeof useJellyfinTest>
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
  if (testMutation.isSuccess) {
    const { serverName, version } = testMutation.data
    const text = serverName
      ? t('settings.integrations.jellyfin.connectedNamed', { serverName, version })
      : t('settings.integrations.jellyfin.connected', { version })
    return (
      <span role="status" className="flex items-start gap-1.5 text-[13px] text-success">
        <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{text}</span>
      </span>
    )
  }
  if (testMutation.isError) {
    return (
      <span role="alert" className="flex items-start gap-1.5 text-[13px] text-destructive">
        <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{errorMessage(testMutation.error)}</span>
      </span>
    )
  }
  return null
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
    const when = formatAttemptTime(attempt.at, lang, t('settings.integrations.refresh.todayAt'))
    if (attempt.ok) {
      return (
        <span className="text-[13px] text-muted-foreground">
          {t('settings.integrations.refresh.sent', { when, count: attempt.count })}
        </span>
      )
    }
    const reasonKey = shortAttemptReasonKey(attempt.error)
    const reason = reasonKey
      ? t(`settings.integrations.refresh.reasons.${reasonKey}`)
      : (attempt.error ?? 'INTERNAL')
    return (
      <span role="status" className="flex items-start gap-1.5 text-[13px] text-warning">
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          {t('settings.integrations.refresh.failed', { when, count: attempt.count, reason })}
        </span>
      </span>
    )
  }

  return (
    <span className="text-[13px] text-muted-foreground">
      {t('settings.integrations.refresh.never')}
    </span>
  )
}
