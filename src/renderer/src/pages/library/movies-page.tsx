import { memo, useCallback, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { LibrarySubtitle, MovieCoverage, RadarrLibraryMovieItem } from '@shared/ipc-contract'
import { useIntegration } from '@renderer/data/integrations'
import { useRadarrMovies, useRefreshRadarrMovies } from '@renderer/data/library'
import { languageName } from '@renderer/lib/languages'
import { matchActiveMovieJobs, type ActiveLibraryJobState } from '@renderer/lib/library-jobs'
import { cn } from '@renderer/lib/utils'
import { matchesLibraryTargetLanguage } from './library-list'
import {
  LIBRARY_DEFAULT_TARGET_VALUE,
  LibraryActiveJobBadge,
  LibraryListView,
  LibraryPendingCell,
  LibraryTableRow
} from './library-list-view'
import { isMovieIncomplete, orderMovieSubtitles } from './movies-list'

const MAX_VISIBLE_SUBTITLE_CHIPS = 4

const GRID_COLUMNS =
  'grid items-center gap-2.5 px-3 grid-cols-[minmax(0,1.2fr)_110px] @xl:grid-cols-[minmax(140px,1.2fr)_minmax(84px,0.55fr)_minmax(108px,0.72fr)_minmax(180px,1.1fr)] @3xl:grid-cols-[minmax(150px,1.2fr)_minmax(68px,0.42fr)_minmax(96px,0.58fr)_minmax(120px,0.72fr)_minmax(220px,1.25fr)]'

function MovieCoverageCell({
  coverage,
  computing
}: {
  coverage: MovieCoverage
  computing: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  if (coverage.state === 'pending') {
    return <LibraryPendingCell computing={computing} />
  }
  if (coverage.state === 'error') {
    return (
      <span className="text-xs text-destructive" title={coverage.message}>
        {t('library.movies.coverageError')}
      </span>
    )
  }
  if (coverage.state === 'no-file') {
    return (
      <span className="text-xs whitespace-nowrap text-muted-foreground">
        {t('library.movies.coverageNoFile')}
      </span>
    )
  }

  // Placeholder until the "Not wanted" cell is designed (Bazarr marks the movie as not wanted).
  if (coverage.state === 'not_wanted') {
    return <span className="data text-xs text-muted-foreground">—</span>
  }

  if (coverage.covered) {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-success"
        title={coverage.fileMissing ? t('library.movies.coverageFileMissing') : undefined}
      >
        <span aria-hidden>✓</span>
        <span>{t('library.movies.coverageCovered')}</span>
      </span>
    )
  }

  if (coverage.fileMissing) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-warning">
        <span aria-hidden>✗</span>
        <span>{t('library.movies.coverageFileMissing')}</span>
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
      <span aria-hidden>✗</span>
      <span>{t('library.movies.coverageMissing')}</span>
    </span>
  )
}

interface SubtitleChipLabels {
  unknownLang: string
  tagEmbedded: string
  tagLoose: string
  tagSdh: string
  tagForced: string
}

function formatSubtitleChipLabel(
  sub: LibrarySubtitle,
  labels: SubtitleChipLabels
): { langLabel: string; detail: string } {
  const langLabel = sub.language ?? labels.unknownLang
  const originText =
    sub.source === 'embedded' ? labels.tagEmbedded : sub.format ? `.${sub.format}` : labels.tagLoose
  const parts = [originText]
  if (sub.sdh) parts.push(labels.tagSdh)
  if (sub.forced) parts.push(labels.tagForced)
  return { langLabel, detail: parts.join(' · ') }
}

function MovieSubtitlesCell({
  coverage,
  targetLang
}: {
  coverage: MovieCoverage
  targetLang: string | null | undefined
}): React.JSX.Element {
  const { t } = useTranslation()
  if (coverage.state !== 'ready' || coverage.subtitles.length === 0) {
    return <span className="data text-xs text-muted-foreground">—</span>
  }

  const labels: SubtitleChipLabels = {
    unknownLang: t('library.movies.unknownLang'),
    tagEmbedded: t('library.movies.tagEmbedded'),
    tagLoose: t('library.movies.tagLoose'),
    tagSdh: t('library.movies.tagSdh'),
    tagForced: t('library.movies.tagForced')
  }

  const ordered = orderMovieSubtitles(coverage.subtitles, targetLang)
  const visible = ordered.slice(0, MAX_VISIBLE_SUBTITLE_CHIPS)
  const hidden = ordered.slice(MAX_VISIBLE_SUBTITLE_CHIPS)

  return (
    <div className="flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden">
      {visible.map((sub, idx) => {
        const isTarget = !sub.forced && matchesLibraryTargetLanguage(sub.language, targetLang)
        const toneClass = sub.forced
          ? 'border-warning/35 bg-warning/15 text-warning'
          : isTarget
            ? 'border-primary/40 bg-primary-soft text-primary font-semibold'
            : sub.source === 'embedded'
              ? 'border-violet/25 bg-secondary text-secondary-foreground'
              : 'border-border bg-muted text-foreground'
        const { langLabel, detail } = formatSubtitleChipLabel(sub, labels)

        return (
          <span
            key={`${sub.source}-${sub.language ?? 'und'}-${sub.format ?? ''}-${sub.forced ? 'f' : 'n'}-${idx}`}
            data-target-lang={isTarget ? 'true' : undefined}
            data-forced={sub.forced ? 'true' : undefined}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
              toneClass
            )}
          >
            <span className="data">{langLabel}</span>
            <span>· {detail}</span>
          </span>
        )
      })}
      {hidden.length > 0 ? (
        <span
          className="data inline-flex shrink-0 items-center rounded-md border border-border bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground"
          title={hidden
            .map((sub) => {
              const { langLabel, detail } = formatSubtitleChipLabel(sub, labels)
              return `${langLabel} · ${detail}`
            })
            .join(', ')}
        >
          {t('library.movies.moreSubtitles', { count: hidden.length })}
        </span>
      ) : null}
    </div>
  )
}

const MovieRow = memo(function MovieRow({
  item,
  topPx,
  rowIndex,
  activeJob,
  lang,
  computing,
  onOpen
}: {
  item: RadarrLibraryMovieItem
  topPx: number
  rowIndex: number
  activeJob: ActiveLibraryJobState | undefined
  lang: string
  computing: boolean
  onOpen: (id: number) => void
}): React.JSX.Element {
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

      <div
        role="cell"
        className="data hidden justify-self-center truncate text-center text-xs text-muted-foreground @xl:block"
        title={targetLangTitle}
      >
        {item.targetLang ?? '—'}
      </div>

      <div role="cell" className="justify-self-end text-right @xl:justify-self-start @xl:text-left">
        <MovieCoverageCell coverage={item.coverage} computing={computing} />
      </div>

      <div role="cell" className="hidden min-w-0 @xl:block">
        <MovieSubtitlesCell coverage={item.coverage} targetLang={item.targetLang} />
      </div>
    </LibraryTableRow>
  )
})

export function MoviesPage(): React.JSX.Element {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const integration = useIntegration('radarr')
  const radarrEnabled = Boolean(integration.data?.enabled)

  const [selectedTargetLang, setSelectedTargetLang] = useState<string>(LIBRARY_DEFAULT_TARGET_VALUE)
  const targetLangOverride =
    selectedTargetLang === LIBRARY_DEFAULT_TARGET_VALUE ? undefined : selectedTargetLang

  const moviesQuery = useRadarrMovies({
    targetLang: targetLangOverride,
    enabled: radarrEnabled
  })
  const refreshMutation = useRefreshRadarrMovies()

  const handlePrioritize = useCallback((ids: number[]) => {
    void window.api.library.radarrPrioritize(ids).catch(() => undefined)
  }, [])

  const openMovie = useCallback(
    (id: number) => {
      void navigate({ to: '/movies/$movieId', params: { movieId: String(id) } })
    },
    [navigate]
  )

  const handleRefresh = useCallback(() => {
    if (!radarrEnabled || refreshMutation.isPending) return
    if (moviesQuery.isError) {
      void moviesQuery.refetch()
      return
    }
    refreshMutation.mutate({ targetLang: targetLangOverride })
  }, [radarrEnabled, refreshMutation, moviesQuery, targetLangOverride])

  return (
    <LibraryListView
      integrationSubtab="radarr"
      titleId="movies-page-title"
      title={t('pages.movies.title')}
      integration={{
        enabled: radarrEnabled,
        isPending: integration.isPending,
        isError: integration.isError,
        error: integration.error,
        refetch: () => void integration.refetch()
      }}
      listQuery={{
        isPending: moviesQuery.isPending,
        isError: moviesQuery.isError,
        isFetching: moviesQuery.isFetching,
        error: moviesQuery.error,
        data: moviesQuery.data,
        refetch: () => void moviesQuery.refetch()
      }}
      selectedTargetLang={selectedTargetLang}
      onTargetLangChange={setSelectedTargetLang}
      isRefreshing={refreshMutation.isPending}
      onRefresh={handleRefresh}
      onPrioritize={handlePrioritize}
      onOpenItem={openMovie}
      isIncomplete={isMovieIncomplete}
      matchActiveJobs={matchActiveMovieJobs}
      countLabel={(count) => t('library.movies.count', { count })}
      filteredCountLabel={(shown, total) => t('library.movies.filteredCount', { shown, total })}
      incompleteLabel={t('library.movies.incomplete')}
      incompleteHint={t('library.movies.incompleteHint')}
      footerText={t('library.movies.footer')}
      loadingText={t('library.movies.loading')}
      disabledTitle={t('library.movies.disabledTitle')}
      disabledBody={t('library.movies.disabledBody')}
      errorTitle={t('library.movies.errorTitle')}
      emptyTitle={t('library.movies.emptyTitle')}
      emptyBody={t('library.movies.emptyBody')}
      noMatchTitle={t('library.movies.noMatchTitle')}
      noMatchBody={t('library.movies.noMatchBody')}
      gridColumnsClassName={GRID_COLUMNS}
      renderHeaderCells={() => (
        <>
          <div role="columnheader">{t('library.movies.cols.title')}</div>
          <div role="columnheader" className="hidden @3xl:block">
            {t('library.movies.cols.year')}
          </div>
          <div role="columnheader" className="hidden justify-self-center text-center @xl:block">
            {t('library.movies.cols.targetLang')}
          </div>
          <div
            role="columnheader"
            className="justify-self-end text-right @xl:justify-self-start @xl:text-left"
          >
            {t('library.movies.cols.coverage')}
          </div>
          <div role="columnheader" className="hidden @xl:block">
            {t('library.movies.cols.subtitles')}
          </div>
        </>
      )}
      renderRow={({ item, topPx, rowIndex, activeJob, lang, computing, onOpen }) => (
        <MovieRow
          key={item.id}
          item={item}
          topPx={topPx}
          rowIndex={rowIndex}
          activeJob={activeJob}
          lang={lang}
          computing={computing}
          onOpen={onOpen}
        />
      )}
    />
  )
}
