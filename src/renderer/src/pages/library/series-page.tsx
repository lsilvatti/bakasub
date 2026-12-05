import { memo, useCallback, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { SeriesCoverage, SonarrLibrarySeriesItem } from '@shared/ipc-contract'
import { useIntegration } from '@renderer/data/integrations'
import { useRefreshSonarrSeries, useSonarrSeries } from '@renderer/data/library'
import { formatInt } from '@renderer/lib/format'
import { languageName } from '@renderer/lib/languages'
import { matchActiveSeriesJobs, type ActiveLibraryJobState } from '@renderer/lib/library-jobs'
import { cn } from '@renderer/lib/utils'
import {
  LIBRARY_DEFAULT_TARGET_VALUE,
  LibraryActiveJobBadge,
  LibraryListView,
  LibraryPendingCell,
  LibraryTableRow
} from './library-list-view'
import { isSeriesIncomplete } from './series-list'

const GRID_COLUMNS =
  'grid items-center gap-2.5 px-3 grid-cols-[minmax(150px,1.35fr)_92px] @xl:grid-cols-[minmax(140px,1.25fr)_minmax(98px,0.68fr)_minmax(84px,0.58fr)_minmax(136px,0.92fr)] @3xl:grid-cols-[minmax(150px,1.35fr)_minmax(68px,0.45fr)_minmax(118px,0.78fr)_minmax(118px,0.78fr)_minmax(96px,0.62fr)_minmax(164px,1.08fr)]'

const KNOWN_STATUSES = new Set(['continuing', 'ended', 'upcoming', 'deleted'])

function SeriesStatusBadge({ status }: { status: string | null }): React.JSX.Element {
  const { t } = useTranslation()
  if (!status) {
    return <span className="text-xs text-muted-foreground">—</span>
  }
  const normalized = status.toLowerCase()
  const label = KNOWN_STATUSES.has(normalized)
    ? t(`library.series.status.${normalized as 'continuing' | 'ended' | 'upcoming' | 'deleted'}`)
    : status
  const dotClass =
    normalized === 'continuing'
      ? 'bg-success'
      : normalized === 'upcoming'
        ? 'bg-violet'
        : 'bg-muted-foreground/65'
  const textClass = normalized === 'continuing' ? 'text-foreground' : 'text-muted-foreground'

  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs whitespace-nowrap', textClass)}>
      <span className={cn('size-1.5 shrink-0 rounded-full', dotClass)} aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  )
}

function SeriesCoverageCell({
  coverage,
  lang
}: {
  coverage: SeriesCoverage
  lang: string
}): React.JSX.Element {
  const { t } = useTranslation()
  if (coverage.state === 'pending') {
    return <LibraryPendingCell />
  }
  if (coverage.state === 'error') {
    return (
      <span className="text-xs text-destructive" title={coverage.message}>
        {t('library.series.coverageError')}
      </span>
    )
  }
  if (coverage.total === 0) {
    return <span className="data text-xs text-muted-foreground">—</span>
  }

  const pct = Math.round((coverage.covered / coverage.total) * 100)
  const complete = coverage.covered === coverage.total
  const none = coverage.covered === 0
  const textTone = complete ? 'text-success' : none ? 'text-muted-foreground' : 'text-foreground'
  const barTone = complete ? 'bg-success' : none ? 'bg-muted-foreground' : 'bg-primary'

  return (
    <span
      className={cn(
        'inline-flex items-center justify-end gap-2 text-xs whitespace-nowrap',
        textTone
      )}
    >
      <span
        className="hidden h-1.5 w-14 shrink-0 overflow-hidden rounded-md bg-muted @xl:block @3xl:w-[76px]"
        aria-hidden
      >
        <span
          className={cn('block h-full rounded-md transition-[width] duration-300', barTone)}
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="data">
        {formatInt(coverage.covered, lang)}/{formatInt(coverage.total, lang)}
      </span>
    </span>
  )
}

const SeriesRow = memo(function SeriesRow({
  item,
  topPx,
  rowIndex,
  activeJob,
  lang,
  onOpen
}: {
  item: SonarrLibrarySeriesItem
  topPx: number
  rowIndex: number
  activeJob: ActiveLibraryJobState | undefined
  lang: string
  onOpen: (id: number) => void
}): React.JSX.Element {
  const originalLang = item.audioLanguage ? languageName(item.audioLanguage, lang) : '—'
  const targetLangTitle = item.targetLang ? languageName(item.targetLang, lang) : undefined

  return (
    <LibraryTableRow
      itemId={item.id}
      topPx={topPx}
      rowIndex={rowIndex}
      gridClassName={GRID_COLUMNS}
      onOpen={onOpen}
    >
      <div role="cell" className="flex min-w-0 items-center gap-2">
        <span className="truncate text-[13px] font-medium text-foreground" title={item.title}>
          {item.title}
        </span>
        <LibraryActiveJobBadge state={activeJob} />
      </div>

      <div role="cell" className="data hidden text-xs text-foreground @3xl:block">
        {item.year > 0 ? item.year : '—'}
      </div>

      <div role="cell" className="hidden truncate text-xs text-muted-foreground @3xl:block">
        {originalLang}
      </div>

      <div role="cell" className="hidden @xl:block">
        <SeriesStatusBadge status={item.status} />
      </div>

      <div
        role="cell"
        className="data hidden justify-self-center truncate text-center text-xs text-muted-foreground @xl:block"
        title={targetLangTitle}
      >
        {item.targetLang ?? '—'}
      </div>

      <div role="cell" className="justify-self-end text-right">
        <SeriesCoverageCell coverage={item.coverage} lang={lang} />
      </div>
    </LibraryTableRow>
  )
})

export function SeriesPage(): React.JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const integration = useIntegration('sonarr')
  const sonarrEnabled = Boolean(integration.data?.enabled)

  const [selectedTargetLang, setSelectedTargetLang] = useState<string>(LIBRARY_DEFAULT_TARGET_VALUE)
  const targetLangOverride =
    selectedTargetLang === LIBRARY_DEFAULT_TARGET_VALUE ? undefined : selectedTargetLang

  const seriesQuery = useSonarrSeries({
    targetLang: targetLangOverride,
    enabled: sonarrEnabled
  })
  const refreshMutation = useRefreshSonarrSeries()

  const handlePrioritize = useCallback((ids: number[]) => {
    void window.api.library.sonarrPrioritize(ids).catch(() => undefined)
  }, [])

  const openSeries = useCallback(
    (id: number) => {
      void navigate({ to: '/series/$seriesId', params: { seriesId: String(id) } })
    },
    [navigate]
  )

  const handleRefresh = useCallback(() => {
    if (!sonarrEnabled || refreshMutation.isPending) return
    if (seriesQuery.isError) {
      void seriesQuery.refetch()
      return
    }
    refreshMutation.mutate({ targetLang: targetLangOverride })
  }, [sonarrEnabled, refreshMutation, seriesQuery, targetLangOverride])

  return (
    <LibraryListView
      integrationSubtab="sonarr"
      titleId="series-page-title"
      title={t('pages.series.title')}
      integration={{
        enabled: sonarrEnabled,
        isPending: integration.isPending,
        isError: integration.isError,
        error: integration.error,
        refetch: () => void integration.refetch()
      }}
      listQuery={{
        isPending: seriesQuery.isPending,
        isError: seriesQuery.isError,
        isFetching: seriesQuery.isFetching,
        error: seriesQuery.error,
        data: seriesQuery.data,
        refetch: () => void seriesQuery.refetch()
      }}
      selectedTargetLang={selectedTargetLang}
      onTargetLangChange={setSelectedTargetLang}
      isRefreshing={refreshMutation.isPending}
      onRefresh={handleRefresh}
      onPrioritize={handlePrioritize}
      onOpenItem={openSeries}
      isIncomplete={isSeriesIncomplete}
      matchActiveJobs={matchActiveSeriesJobs}
      countLabel={(count) => t('library.series.count', { count })}
      filteredCountLabel={(shown, total) => t('library.series.filteredCount', { shown, total })}
      incompleteLabel={t('library.series.incomplete')}
      incompleteHint={t('library.series.incompleteHint')}
      footerText={t('library.series.footer')}
      loadingText={t('library.series.loading')}
      disabledTitle={t('library.series.disabledTitle')}
      disabledBody={t('library.series.disabledBody')}
      errorTitle={t('library.series.errorTitle')}
      emptyTitle={t('library.series.emptyTitle')}
      emptyBody={t('library.series.emptyBody')}
      noMatchTitle={t('library.series.noMatchTitle')}
      noMatchBody={t('library.series.noMatchBody')}
      gridColumnsClassName={GRID_COLUMNS}
      renderHeaderCells={() => (
        <>
          <div role="columnheader">{t('library.series.cols.title')}</div>
          <div role="columnheader" className="hidden @3xl:block">
            {t('library.series.cols.year')}
          </div>
          <div role="columnheader" className="hidden @3xl:block">
            {t('library.series.cols.originalLang')}
          </div>
          <div role="columnheader" className="hidden @xl:block">
            {t('library.series.cols.status')}
          </div>
          <div role="columnheader" className="hidden justify-self-center text-center @xl:block">
            {t('library.series.cols.targetLang')}
          </div>
          <div role="columnheader" className="justify-self-end text-right">
            {t('library.series.cols.coverage')}
          </div>
        </>
      )}
      renderRow={({ item, topPx, rowIndex, activeJob, lang, onOpen }) => (
        <SeriesRow
          key={item.id}
          item={item}
          topPx={topPx}
          rowIndex={rowIndex}
          activeJob={activeJob}
          lang={lang}
          onOpen={onOpen}
        />
      )}
    />
  )
}
