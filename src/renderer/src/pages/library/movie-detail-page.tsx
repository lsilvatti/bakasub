import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { AlertTriangle, CheckCircle2, Languages } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LibrarySubtitle, RadarrMovieDetail } from '@shared/ipc-contract'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { usePageBackdrop } from '@renderer/components/media/backdrop-context'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { useIntegration } from '@renderer/data/integrations'
import { useJobs } from '@renderer/data/jobs'
import { useRadarrMovieDetail, useRefreshRadarrMovieDetail } from '@renderer/data/library'
import { errorMessage } from '@renderer/i18n/error-message'
import { baseName } from '@renderer/lib/format'
import { languageName } from '@renderer/lib/languages'
import { matchActiveMovieDetailJob } from '@renderer/lib/library-jobs'
import {
  dispatchLibraryWizardEntry,
  type LibraryWizardEntryHandler,
  type LibraryWizardMovieContext
} from '@renderer/lib/library-wizard-entry'
import {
  LibraryDetailHeader,
  LibraryDetailSkeleton,
  LibraryDetailStatePanel,
  LibraryDetailTopBar,
  LibraryFileMissingBanner,
  LibraryJobCell,
  LibrarySubtitleLegend,
  LibrarySubtitleTagButton
} from './library-detail-shared'
import { matchesLibraryTargetLanguage } from './library-list'

function toMovieContext(detail: RadarrMovieDetail, filePath: string): LibraryWizardMovieContext {
  return {
    kind: 'movie',
    movieId: detail.movie.id,
    title: detail.movie.title,
    year: detail.movie.year,
    tmdbId: detail.movie.tmdbId,
    imdbId: detail.movie.imdbId,
    targetLang: detail.targetLang,
    path: detail.movie.path,
    filePath
  }
}

export function MovieDetailPage({
  onWizardEntry = dispatchLibraryWizardEntry
}: {
  onWizardEntry?: LibraryWizardEntryHandler
} = {}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { movieId } = useParams({ from: '/shell/movies/$movieId' })
  const numericMovieId = Number(movieId)
  const validMovieId = Number.isInteger(numericMovieId) && numericMovieId > 0

  const integration = useIntegration('radarr')
  const radarrEnabled = Boolean(integration.data?.enabled)

  const detailQuery = useRadarrMovieDetail({
    movieId: numericMovieId,
    enabled: radarrEnabled && validMovieId
  })
  const refreshMutation = useRefreshRadarrMovieDetail()
  const jobsQuery = useJobs()

  const detail = detailQuery.data
  usePageBackdrop(radarrEnabled ? (detail?.movie.backdropUrl ?? undefined) : undefined)

  const [probingTagKey, setProbingTagKey] = useState<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Reset local probing state when navigating between movies.
  const [lastMovieParam, setLastMovieParam] = useState(movieId)
  if (movieId !== lastMovieParam) {
    setLastMovieParam(movieId)
    setProbingTagKey(null)
  }

  const subtitles = useMemo(
    () =>
      detail?.coverage.state === 'ready' || detail?.coverage.state === 'not_wanted'
        ? detail.coverage.subtitles
        : [],
    [detail]
  )

  const activeJob = useMemo(
    () =>
      detail && (detail.coverage.state === 'ready' || detail.coverage.state === 'not_wanted')
        ? matchActiveMovieDetailJob(detail.movie, subtitles, jobsQuery.data ?? [])
        : null,
    [detail, subtitles, jobsQuery.data]
  )

  const filePath = detail?.movie.filePath ?? null
  const scanned =
    detail?.coverage.state === 'ready' || detail?.coverage.state === 'not_wanted'
      ? detail.coverage
      : null
  const fileMissing = scanned ? scanned.fileMissing : false
  const canTranslate = Boolean(detail && scanned && !fileMissing && filePath)

  const handleTranslateMovie = useCallback(() => {
    if (!detail || !canTranslate || !filePath) return
    void onWizardEntry({
      kind: 'movie-file',
      movie: toMovieContext(detail, filePath)
    })
  }, [detail, canTranslate, filePath, onWizardEntry])

  const handleSubtitleClick = useCallback(
    async (subtitle: LibrarySubtitle, tagKey: string) => {
      if (!detail || !canTranslate || !filePath) return
      const req = {
        kind: 'movie-subtitle' as const,
        movie: toMovieContext(detail, filePath),
        subtitle
      }
      if (subtitle.source === 'embedded') {
        setProbingTagKey(tagKey)
        try {
          await onWizardEntry(req)
        } finally {
          if (mountedRef.current) {
            setProbingTagKey((cur) => (cur === tagKey ? null : cur))
          }
        }
        return
      }
      void onWizardEntry(req)
    },
    [detail, canTranslate, filePath, onWizardEntry]
  )

  const handleRefresh = useCallback(() => {
    if (!radarrEnabled || !validMovieId || refreshMutation.isPending) return
    if (detailQuery.isError) {
      void detailQuery.refetch()
      return
    }
    refreshMutation.mutate({ movieId: numericMovieId })
  }, [radarrEnabled, validMovieId, refreshMutation, detailQuery, numericMovieId])

  const isRefreshing = refreshMutation.isPending || detailQuery.isRefetching
  const targetLangDisplay = detail?.targetLang
    ? languageName(detail.targetLang, i18n.language)
    : null

  const readyCoverage = detail?.coverage.state === 'ready' ? detail.coverage : null
  const hasOnlyForced = Boolean(
    detail &&
    readyCoverage &&
    !readyCoverage.covered &&
    readyCoverage.subtitles.some(
      (s) => s.forced && matchesLibraryTargetLanguage(s.language, detail.targetLang)
    )
  )

  const headerPath = detail?.movie.filePath ?? detail?.movie.path ?? null
  const fileLabel = filePath ? baseName(filePath) : '—'

  return (
    <div className="mx-auto grid max-w-[980px] gap-3.5 px-3 py-4 sm:px-6 sm:py-5">
      <LibraryDetailTopBar
        backTo="/movies"
        backLabel={t('library.movieDetail.backToMovies')}
        showRefresh={validMovieId && radarrEnabled}
        isRefreshing={isRefreshing}
        refreshDisabled={isRefreshing || detailQuery.isPending}
        onRefresh={handleRefresh}
      />

      {!validMovieId ? (
        <LibraryDetailStatePanel
          title={t('library.movieDetail.invalidIdTitle')}
          body={t('library.movieDetail.invalidIdBody')}
          error
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/movies">{t('library.movieDetail.backToMovies')}</Link>
            </Button>
          }
        />
      ) : integration.isPending ? (
        <LibraryDetailSkeleton ariaLabel={t('library.movieDetail.loading')} rowCount={1} />
      ) : integration.isError ? (
        <LibraryDetailStatePanel
          title={t('library.movieDetail.errorTitle')}
          body={errorMessage(integration.error)}
          error
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => void integration.refetch()}>
                {t('actions.retry')}
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link to="/settings" search={{ tab: 'integrations', subtab: 'radarr' }}>
                  {t('library.controls.openSettings')}
                </Link>
              </Button>
            </>
          }
        />
      ) : !radarrEnabled ? (
        <LibraryDetailStatePanel
          title={t('library.movies.disabledTitle')}
          body={t('library.movies.disabledBody')}
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings" search={{ tab: 'integrations', subtab: 'radarr' }}>
                {t('library.controls.openSettings')}
              </Link>
            </Button>
          }
        />
      ) : detailQuery.isPending ? (
        <LibraryDetailSkeleton ariaLabel={t('library.movieDetail.loading')} rowCount={1} />
      ) : detailQuery.isError ? (
        <LibraryDetailStatePanel
          title={t('library.movieDetail.errorTitle')}
          body={errorMessage(detailQuery.error)}
          error
          actions={
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={detailQuery.isFetching}
                onClick={() => void detailQuery.refetch()}
              >
                {t('actions.retry')}
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link to="/settings" search={{ tab: 'integrations', subtab: 'radarr' }}>
                  {t('library.controls.openSettings')}
                </Link>
              </Button>
            </>
          }
        />
      ) : detail ? (
        <>
          <LibraryDetailHeader
            posterUrl={detail.movie.posterUrl}
            title={detail.movie.title}
            year={detail.movie.year}
            sourceLabel="Radarr"
            fallbackIcon="film"
            coverage={
              scanned?.state === 'not_wanted' ? (
                <>
                  <span className="text-[13px] font-medium text-muted-foreground">
                    {t('library.coverageNotWanted')}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t('library.coverageNotWantedHint')}
                  </span>
                </>
              ) : readyCoverage ? (
                <>
                  <span
                    className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${
                      readyCoverage.covered ? 'text-success' : 'text-warning'
                    }`}
                  >
                    {readyCoverage.covered ? (
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden />
                    ) : (
                      <AlertTriangle className="size-4 shrink-0" aria-hidden />
                    )}
                    <span>
                      {readyCoverage.covered
                        ? targetLangDisplay
                          ? t('library.movieDetail.coverageOkWithLang', { lang: targetLangDisplay })
                          : t('library.movieDetail.coverageOkGeneric')
                        : targetLangDisplay
                          ? t('library.movieDetail.coverageMissingWithLang', {
                              lang: targetLangDisplay
                            })
                          : t('library.movieDetail.coverageMissingGeneric')}
                    </span>
                  </span>
                  {hasOnlyForced ? (
                    <Badge tone="warning">{t('library.movieDetail.forcedOnly')}</Badge>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {t('library.seriesDetail.forcedExcludedNote')}
                  </span>
                </>
              ) : (
                <span className="text-[13px] text-muted-foreground">
                  {t('library.movieDetail.coverageNoFile')}
                </span>
              )
            }
            warnings={
              scanned && scanned.warnings.length > 0 && !scanned.fileMissing ? (
                <p className="inline-flex items-center gap-1.5 text-xs text-warning">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                  <span>{t('library.seriesDetail.folderUnreadableWarning')}</span>
                </p>
              ) : null
            }
            overview={detail.movie.overview}
            path={headerPath}
          />

          {!scanned || !filePath ? (
            <LibraryDetailStatePanel
              title={t('library.movieDetail.noFileTitle')}
              body={t('library.movieDetail.noFileBody')}
            />
          ) : (
            <>
              <section className="@container overflow-hidden rounded-md border bg-card/92 backdrop-blur-md">
                <div className="flex items-center justify-between gap-2 border-b bg-muted/45 px-3.5 py-2.5 sm:px-4">
                  <h2 className="text-sm font-semibold text-foreground">
                    {t('library.movieDetail.fileHeading')}
                  </h2>
                </div>

                <div
                  data-movie-id={detail.movie.id}
                  className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-3.5 gap-y-2.5 px-3.5 py-3.5 transition-colors hover:bg-accent/45 sm:px-4 @xl:grid-cols-[minmax(0,1fr)_auto] @3xl:grid-cols-[minmax(0,1.35fr)_auto_minmax(0,1.45fr)_auto]"
                >
                  <div className="grid min-w-0 gap-0.5">
                    <MiddleTruncate
                      text={fileLabel}
                      title={filePath}
                      className="data text-[13px] font-medium text-foreground"
                    />
                    <MiddleTruncate
                      text={filePath}
                      title={filePath}
                      className="data text-[11px] text-muted-foreground"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground @xl:col-span-full @3xl:col-span-1">
                    <span>{t('library.seriesDetail.audioLabel')}:</span>
                    <span className="data text-foreground">
                      {detail.movie.audioLanguage ?? '—'}
                    </span>
                  </div>

                  <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-1.5 @xl:col-span-full @3xl:col-span-1">
                    {scanned.subtitles.length > 0 ? (
                      scanned.subtitles.map((sub, idx) => {
                        const tagKey = `${detail.movie.id}:${idx}`
                        return (
                          <LibrarySubtitleTagButton
                            key={`${sub.source}-${sub.language ?? 'und'}-${sub.path ?? idx}-${sub.forced ? 'f' : 'n'}`}
                            sub={sub}
                            tagKey={tagKey}
                            targetLang={detail.targetLang}
                            disabled={scanned.fileMissing}
                            isProbing={probingTagKey === tagKey}
                            onClick={handleSubtitleClick}
                          />
                        )
                      })
                    ) : !scanned.fileMissing && scanned.warnings.length === 0 ? (
                      <span className="text-xs text-muted-foreground">
                        {t('library.movieDetail.noSubtitles')}
                      </span>
                    ) : null}

                    {scanned.warnings.length > 0 && !scanned.fileMissing ? (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] text-warning"
                        title={scanned.warnings[0]?.path}
                      >
                        <AlertTriangle className="size-3 shrink-0" aria-hidden />
                        <span>{t('library.seriesDetail.folderUnreadableWarning')}</span>
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 @xl:col-start-2 @xl:row-start-1 @xl:justify-end @3xl:col-start-auto @3xl:row-start-auto">
                    {scanned.fileMissing ? null : activeJob ? (
                      <LibraryJobCell job={activeJob} />
                    ) : (
                      <Button
                        variant="default"
                        className="w-full @xl:w-auto"
                        onClick={handleTranslateMovie}
                      >
                        <Languages aria-hidden />
                        <span>{t('library.movieDetail.translate')}</span>
                      </Button>
                    )}
                  </div>

                  {scanned.fileMissing ? (
                    <LibraryFileMissingBanner
                      path={filePath}
                      description={t('library.movieDetail.fileNotFoundDesc')}
                      settingsSubtab="radarr"
                      className="col-span-full"
                    />
                  ) : null}
                </div>
              </section>

              <LibrarySubtitleLegend targetLang={detail.targetLang} />
            </>
          )}
        </>
      ) : null}
    </div>
  )
}
