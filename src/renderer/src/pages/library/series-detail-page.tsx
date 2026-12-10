import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { AlertTriangle, ChevronDown, Languages } from 'lucide-react'
import { Trans, useTranslation } from 'react-i18next'
import type { LibrarySubtitle, SonarrEpisodeItem, SonarrSeriesDetail } from '@shared/ipc-contract'
import { Collapse } from '@renderer/components/common/collapse'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { usePageBackdrop } from '@renderer/components/media/backdrop-context'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { Progress } from '@renderer/components/ui/progress'
import { useIntegration } from '@renderer/data/integrations'
import { useJobs } from '@renderer/data/jobs'
import { useRefreshSonarrSeriesDetail, useSonarrSeriesDetail } from '@renderer/data/library'
import { errorMessage } from '@renderer/i18n/error-message'
import { baseName, formatInt } from '@renderer/lib/format'
import { languageName } from '@renderer/lib/languages'
import { matchActiveEpisodeJobs, type ActiveEpisodeJob } from '@renderer/lib/library-jobs'
import {
  dispatchLibraryWizardEntry,
  type LibraryWizardEntryHandler,
  type LibraryWizardEpisodeRef,
  type LibraryWizardSeriesContext
} from '@renderer/lib/library-wizard-entry'
import { cn } from '@renderer/lib/utils'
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
import {
  computeEpisodeVirtualWindow,
  formatEpisodeCode,
  getSeasonSelectionState,
  groupEpisodesBySeason,
  isEpisodeSelectable,
  toggleSeasonSelection,
  type SeasonGroup
} from './series-detail'

const VIRTUALIZE_THRESHOLD = 30
const ESTIMATED_ROW_HEIGHT = 64
const VIRTUAL_OVERSCAN = 8
const KNOWN_SERIES_STATUSES = new Set(['continuing', 'ended', 'upcoming', 'deleted'])

function toSeriesContext(detail: SonarrSeriesDetail): LibraryWizardSeriesContext {
  return {
    kind: 'series',
    seriesId: detail.series.id,
    title: detail.series.title,
    year: detail.series.year,
    tmdbId: detail.series.tmdbId,
    tvdbId: detail.series.tvdbId,
    imdbId: detail.series.imdbId,
    targetLang: detail.targetLang
  }
}

function toEpisodeRef(ep: SonarrEpisodeItem): LibraryWizardEpisodeRef {
  return {
    episodeId: ep.id,
    episodeFileId: ep.episodeFileId,
    seasonNumber: ep.seasonNumber,
    episodeNumber: ep.episodeNumber,
    title: ep.title,
    path: ep.path
  }
}

function measureOffsetTopWithin(el: HTMLElement, ancestor: HTMLElement): number {
  const elRect = el.getBoundingClientRect()
  const ancRect = ancestor.getBoundingClientRect()
  if (elRect.height > 0 || ancRect.height > 0) {
    return elRect.top - ancRect.top + ancestor.scrollTop
  }
  let top = 0
  let cur: HTMLElement | null = el
  while (cur && cur !== ancestor) {
    top += cur.offsetTop
    cur = cur.offsetParent as HTMLElement | null
  }
  return top
}

const EpisodeRow = memo(function EpisodeRow({
  episode,
  targetLang,
  selected,
  activeJob,
  probingTagKey,
  onToggleEpisode,
  onTranslateEpisode,
  onSubtitleClick
}: {
  episode: SonarrEpisodeItem
  targetLang: string | null
  selected: boolean
  activeJob: ActiveEpisodeJob | undefined
  probingTagKey: string | null
  onToggleEpisode: (episodeId: number) => void
  onTranslateEpisode: (episode: SonarrEpisodeItem) => void
  onSubtitleClick: (episode: SonarrEpisodeItem, sub: LibrarySubtitle, tagKey: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const epCode = formatEpisodeCode(episode.seasonNumber, episode.episodeNumber)
  const selectable = isEpisodeSelectable(episode)
  const fileLabel = episode.path ? baseName(episode.path) : '—'

  return (
    <div
      data-episode-id={episode.id}
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-b px-3.5 py-2.5 transition-colors last:border-b-0 sm:px-4 @xl:grid-cols-[auto_minmax(0,1fr)_auto] @3xl:grid-cols-[auto_minmax(0,1.35fr)_auto_minmax(0,1.45fr)_auto]',
        selected ? 'bg-primary-soft/35' : 'hover:bg-accent/45'
      )}
    >
      <Checkbox
        checked={selectable && selected}
        disabled={!selectable}
        aria-label={`${epCode} ${episode.title}`}
        onCheckedChange={() => {
          if (selectable) onToggleEpisode(episode.id)
        }}
      />

      <div className="grid min-w-0 gap-0.5">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="data shrink-0 text-xs font-semibold text-violet">{epCode}</span>
          <span className="truncate text-[13px] font-medium text-foreground" title={episode.title}>
            {episode.title}
          </span>
        </div>
        {episode.path ? (
          <MiddleTruncate
            text={fileLabel}
            title={episode.path}
            className="data text-[11px] text-muted-foreground"
          />
        ) : (
          <span className="data text-[11px] text-muted-foreground">—</span>
        )}
      </div>

      <div className="col-start-2 flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground @xl:col-span-full @3xl:col-span-1 @3xl:col-start-auto">
        <span>{t('library.seriesDetail.audioLabel')}:</span>
        <span className="data text-foreground">{episode.audioLanguage ?? '—'}</span>
      </div>

      <div className="col-start-2 flex min-w-0 flex-wrap items-center gap-2 sm:gap-1.5 @xl:col-span-full @3xl:col-span-1 @3xl:col-start-auto">
        {episode.subtitles.map((sub, idx) => {
          const tagKey = `${episode.id}:${idx}`
          return (
            <LibrarySubtitleTagButton
              key={`${sub.source}-${sub.language ?? 'und'}-${sub.path ?? idx}-${sub.forced ? 'f' : 'n'}`}
              sub={sub}
              tagKey={tagKey}
              targetLang={targetLang}
              disabled={!selectable}
              isProbing={probingTagKey === tagKey}
              onClick={(clickedSub, key) => onSubtitleClick(episode, clickedSub, key)}
            />
          )
        })}
        {episode.warnings.length > 0 && !episode.fileMissing ? (
          <span
            className="inline-flex items-center gap-1 text-[11px] text-warning"
            title={episode.warnings[0]?.path}
          >
            <AlertTriangle className="size-3 shrink-0" aria-hidden />
            <span>{t('library.seriesDetail.folderUnreadableWarning')}</span>
          </span>
        ) : null}
      </div>

      <div className="col-start-2 flex flex-wrap items-center justify-between gap-2 @xl:col-start-3 @xl:row-start-1 @xl:justify-end @3xl:col-start-auto @3xl:row-start-auto">
        {episode.fileMissing ? null : activeJob ? (
          <LibraryJobCell job={activeJob} />
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={!selectable}
            onClick={() => onTranslateEpisode(episode)}
          >
            {t('library.seriesDetail.translateEpisode')}
          </Button>
        )}
      </div>

      {episode.fileMissing ? (
        <LibraryFileMissingBanner
          path={episode.path}
          description={t('library.seriesDetail.fileNotFoundDesc')}
          settingsSubtab="sonarr"
          className="col-span-full sm:col-start-2 sm:-col-end-1"
        />
      ) : null}
    </div>
  )
})

function SeasonEpisodesList({
  episodes,
  targetLang,
  selectedIds,
  activeJobsByEpisodeId,
  probingTagKey,
  scrollContainerRef,
  onToggleEpisode,
  onTranslateEpisode,
  onSubtitleClick
}: {
  episodes: readonly SonarrEpisodeItem[]
  targetLang: string | null
  selectedIds: ReadonlySet<number>
  activeJobsByEpisodeId: ReadonlyMap<number, ActiveEpisodeJob>
  probingTagKey: string | null
  scrollContainerRef: RefObject<HTMLDivElement | null>
  onToggleEpisode: (episodeId: number) => void
  onTranslateEpisode: (episode: SonarrEpisodeItem) => void
  onSubtitleClick: (episode: SonarrEpisodeItem, sub: LibrarySubtitle, tagKey: string) => void
}): React.JSX.Element {
  const shouldVirtualize = episodes.length > VIRTUALIZE_THRESHOLD
  const listRef = useRef<HTMLDivElement>(null)
  const [scrollMetrics, setScrollMetrics] = useState<{
    scrollTop: number
    viewportHeight: number
    listOffsetTop: number
  }>({
    scrollTop: 0,
    viewportHeight: 0,
    listOffsetTop: 0
  })

  useEffect(() => {
    if (!shouldVirtualize) return
    const listEl = listRef.current
    const scrollEl =
      (scrollContainerRef.current?.closest('main') as HTMLElement | null) ??
      scrollContainerRef.current
    if (!listEl || !scrollEl) return

    let rafId: number | null = null
    const update = (): void => {
      rafId = null
      const scrollTop = scrollEl.scrollTop
      const viewportHeight = scrollEl.clientHeight
      const listOffsetTop = measureOffsetTopWithin(listEl, scrollEl)
      setScrollMetrics((prev) =>
        prev.scrollTop === scrollTop &&
        prev.viewportHeight === viewportHeight &&
        prev.listOffsetTop === listOffsetTop
          ? prev
          : { scrollTop, viewportHeight, listOffsetTop }
      )
    }

    const scheduleUpdate = (): void => {
      if (rafId !== null) return
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(update)
      } else {
        update()
      }
    }

    update()
    scrollEl.addEventListener('scroll', scheduleUpdate, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleUpdate) : null
    ro?.observe(scrollEl)

    return () => {
      scrollEl.removeEventListener('scroll', scheduleUpdate)
      ro?.disconnect()
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId)
      }
    }
  }, [shouldVirtualize, scrollContainerRef, episodes.length])

  const windowSlice = useMemo(() => {
    if (!shouldVirtualize) {
      return {
        startIdx: 0,
        endIdx: episodes.length,
        topSpacerPx: 0,
        bottomSpacerPx: 0
      }
    }
    return computeEpisodeVirtualWindow({
      total: episodes.length,
      scrollTop: scrollMetrics.scrollTop,
      viewportHeight: scrollMetrics.viewportHeight,
      listOffsetTop: scrollMetrics.listOffsetTop,
      rowHeight: ESTIMATED_ROW_HEIGHT,
      overscan: VIRTUAL_OVERSCAN
    })
  }, [shouldVirtualize, episodes.length, scrollMetrics])

  const visibleEpisodes = shouldVirtualize
    ? episodes.slice(windowSlice.startIdx, windowSlice.endIdx)
    : episodes

  return (
    <div ref={listRef} className="grid">
      {windowSlice.topSpacerPx > 0 ? (
        <div style={{ height: `${windowSlice.topSpacerPx}px` }} aria-hidden />
      ) : null}
      {visibleEpisodes.map((ep) => (
        <EpisodeRow
          key={ep.id}
          episode={ep}
          targetLang={targetLang}
          selected={selectedIds.has(ep.id)}
          activeJob={activeJobsByEpisodeId.get(ep.id)}
          probingTagKey={probingTagKey}
          onToggleEpisode={onToggleEpisode}
          onTranslateEpisode={onTranslateEpisode}
          onSubtitleClick={onSubtitleClick}
        />
      ))}
      {windowSlice.bottomSpacerPx > 0 ? (
        <div style={{ height: `${windowSlice.bottomSpacerPx}px` }} aria-hidden />
      ) : null}
    </div>
  )
}

function SeasonPanel({
  season,
  collapsed,
  targetLang,
  selectedIds,
  activeJobsByEpisodeId,
  probingTagKey,
  scrollContainerRef,
  onToggleCollapse,
  onToggleSeason,
  onToggleEpisode,
  onTranslateEpisode,
  onSubtitleClick
}: {
  season: SeasonGroup
  collapsed: boolean
  targetLang: string | null
  selectedIds: ReadonlySet<number>
  activeJobsByEpisodeId: ReadonlyMap<number, ActiveEpisodeJob>
  probingTagKey: string | null
  scrollContainerRef: RefObject<HTMLDivElement | null>
  onToggleCollapse: (seasonNumber: number) => void
  onToggleSeason: (season: SeasonGroup) => void
  onToggleEpisode: (episodeId: number) => void
  onTranslateEpisode: (episode: SonarrEpisodeItem) => void
  onSubtitleClick: (episode: SonarrEpisodeItem, sub: LibrarySubtitle, tagKey: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const selection = useMemo(
    () => getSeasonSelectionState(season.episodes, selectedIds),
    [season.episodes, selectedIds]
  )
  const missingCount = Math.max(0, season.totalCount - season.coveredCount)
  const seasonLabel =
    season.seasonNumber === 0
      ? t('library.seriesDetail.seasonSpecials')
      : t('library.seriesDetail.seasonTitle', { num: season.seasonNumber })
  const panelId = `season-panel-${season.seasonNumber}`

  return (
    <section className="@container overflow-hidden rounded-md border bg-card/92 backdrop-blur-md">
      <div
        className={cn(
          'flex items-center gap-2.5 bg-muted/45 px-3.5 py-2.5 sm:px-4',
          !collapsed && 'border-b'
        )}
      >
        <Checkbox
          checked={selection.checked}
          disabled={selection.disabled}
          aria-label={t('library.seriesDetail.seasonSelectLabel', { season: seasonLabel })}
          onCheckedChange={() => onToggleSeason(season)}
        />

        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={panelId}
          onClick={() => onToggleCollapse(season.seasonNumber)}
          className="group flex min-h-9 min-w-0 flex-1 flex-wrap items-center gap-2 text-left sm:min-h-0"
        >
          <ChevronDown
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-150 ease-out-soft',
              collapsed && '-rotate-90'
            )}
            aria-hidden
          />
          <span className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary">
            {seasonLabel}
          </span>
          <span className="text-xs text-muted-foreground">
            {targetLang ? (
              <Trans
                i18nKey="library.seriesDetail.seasonStatsWithLang"
                values={{
                  total: season.totalCount,
                  covered: season.coveredCount,
                  lang: targetLang
                }}
                components={{ data: <span className="data" /> }}
              />
            ) : (
              <Trans
                i18nKey="library.seriesDetail.seasonStats"
                values={{ total: season.totalCount }}
                components={{ data: <span className="data" /> }}
              />
            )}
          </span>
          {missingCount === 0 && season.totalCount > 0 ? (
            <Badge tone="success">{t('library.seriesDetail.seasonComplete')}</Badge>
          ) : (
            <Badge tone="muted" className="data">
              {t('library.seriesDetail.seasonMissing', { count: missingCount })}
            </Badge>
          )}
        </button>
      </div>

      <Collapse open={!collapsed} id={panelId}>
        <SeasonEpisodesList
          episodes={season.episodes}
          targetLang={targetLang}
          selectedIds={selectedIds}
          activeJobsByEpisodeId={activeJobsByEpisodeId}
          probingTagKey={probingTagKey}
          scrollContainerRef={scrollContainerRef}
          onToggleEpisode={onToggleEpisode}
          onTranslateEpisode={onTranslateEpisode}
          onSubtitleClick={onSubtitleClick}
        />
      </Collapse>
    </section>
  )
}

export function SeriesDetailPage({
  onWizardEntry = dispatchLibraryWizardEntry
}: {
  onWizardEntry?: LibraryWizardEntryHandler
} = {}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const { seriesId } = useParams({ from: '/shell/series/$seriesId' })
  const numericSeriesId = Number(seriesId)
  const validSeriesId = Number.isInteger(numericSeriesId) && numericSeriesId > 0

  const integration = useIntegration('sonarr')
  const sonarrEnabled = Boolean(integration.data?.enabled)

  const detailQuery = useSonarrSeriesDetail({
    seriesId: numericSeriesId,
    enabled: sonarrEnabled && validSeriesId
  })
  const refreshMutation = useRefreshSonarrSeriesDetail()
  const jobsQuery = useJobs()

  const detail = detailQuery.data
  usePageBackdrop(sonarrEnabled ? (detail?.series.backdropUrl ?? undefined) : undefined)

  const pageRef = useRef<HTMLDivElement>(null)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [collapsedOverrides, setCollapsedOverrides] = useState<Record<number, boolean>>({})
  const [probingTagKey, setProbingTagKey] = useState<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Reset local selection/collapse state when navigating between series.
  const [lastSeriesParam, setLastSeriesParam] = useState(seriesId)
  if (seriesId !== lastSeriesParam) {
    setLastSeriesParam(seriesId)
    setSelectedIds(new Set())
    setCollapsedOverrides({})
    setProbingTagKey(null)
  }

  const seasons = useMemo(() => (detail ? groupEpisodesBySeason(detail.episodes) : []), [detail])

  const activeJobsByEpisodeId = useMemo(
    () => (detail ? matchActiveEpisodeJobs(detail.episodes, jobsQuery.data ?? []) : new Map()),
    [detail, jobsQuery.data]
  )

  const selectedEpisodes = useMemo(() => {
    if (!detail) return []
    return detail.episodes.filter((ep) => isEpisodeSelectable(ep) && selectedIds.has(ep.id))
  }, [detail, selectedIds])

  const selectedCount = selectedEpisodes.length

  const handleToggleCollapse = useCallback((seasonNumber: number, defaultCollapsed: boolean) => {
    setCollapsedOverrides((prev) => {
      const current = prev[seasonNumber] ?? defaultCollapsed
      return { ...prev, [seasonNumber]: !current }
    })
  }, [])

  const handleToggleSeason = useCallback((season: SeasonGroup) => {
    setSelectedIds((prev) => toggleSeasonSelection(prev, season.episodes))
  }, [])

  const handleToggleEpisode = useCallback((episodeId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(episodeId)) next.delete(episodeId)
      else next.add(episodeId)
      return next
    })
  }, [])

  const handleTranslateSelected = useCallback(() => {
    if (!detail || selectedEpisodes.length === 0) return
    void onWizardEntry({
      kind: 'series-batch',
      trigger: 'selection',
      series: toSeriesContext(detail),
      episodes: selectedEpisodes.map(toEpisodeRef)
    })
  }, [detail, selectedEpisodes, onWizardEntry])

  const handleTranslateEpisode = useCallback(
    (episode: SonarrEpisodeItem) => {
      if (!detail || !isEpisodeSelectable(episode)) return
      void onWizardEntry({
        kind: 'series-batch',
        trigger: 'episode',
        series: toSeriesContext(detail),
        episodes: [toEpisodeRef(episode)]
      })
    },
    [detail, onWizardEntry]
  )

  const handleSubtitleClick = useCallback(
    async (episode: SonarrEpisodeItem, subtitle: LibrarySubtitle, tagKey: string) => {
      if (!detail || !isEpisodeSelectable(episode)) return
      const req = {
        kind: 'series-subtitle' as const,
        series: toSeriesContext(detail),
        episode: toEpisodeRef(episode),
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
    [detail, onWizardEntry]
  )

  const handleRefresh = useCallback(() => {
    if (!sonarrEnabled || !validSeriesId || refreshMutation.isPending) return
    if (detailQuery.isError) {
      void detailQuery.refetch()
      return
    }
    refreshMutation.mutate({ seriesId: numericSeriesId })
  }, [sonarrEnabled, validSeriesId, refreshMutation, detailQuery, numericSeriesId])

  const isRefreshing = refreshMutation.isPending || detailQuery.isRefetching

  const statusLabel = (() => {
    const raw = detail?.series.status
    if (!raw) return null
    const normalized = raw.toLowerCase()
    return KNOWN_SERIES_STATUSES.has(normalized)
      ? t(`library.series.status.${normalized as 'continuing' | 'ended' | 'upcoming' | 'deleted'}`)
      : raw
  })()

  const targetLangDisplay = detail?.targetLang
    ? languageName(detail.targetLang, i18n.language)
    : null

  const coveragePct =
    detail && detail.coverage.total > 0
      ? Math.round((detail.coverage.covered / detail.coverage.total) * 100)
      : 0

  return (
    <div ref={pageRef} className="mx-auto grid max-w-[980px] gap-3.5 px-3 py-4 sm:px-6 sm:py-5">
      <LibraryDetailTopBar
        backTo="/series"
        backLabel={t('library.seriesDetail.backToSeries')}
        showRefresh={validSeriesId && sonarrEnabled}
        isRefreshing={isRefreshing}
        refreshDisabled={isRefreshing || detailQuery.isPending}
        onRefresh={handleRefresh}
      />

      {!validSeriesId ? (
        <LibraryDetailStatePanel
          title={t('library.seriesDetail.invalidIdTitle')}
          body={t('library.seriesDetail.invalidIdBody')}
          error
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/series">{t('library.seriesDetail.backToSeries')}</Link>
            </Button>
          }
        />
      ) : integration.isPending ? (
        <LibraryDetailSkeleton ariaLabel={t('library.seriesDetail.loading')} />
      ) : integration.isError ? (
        <LibraryDetailStatePanel
          title={t('library.seriesDetail.errorTitle')}
          body={errorMessage(integration.error)}
          error
          actions={
            <>
              <Button variant="outline" size="sm" onClick={() => void integration.refetch()}>
                {t('actions.retry')}
              </Button>
              <Button variant="outline" size="sm" asChild>
                <Link to="/settings" search={{ tab: 'integrations', subtab: 'sonarr' }}>
                  {t('library.controls.openSettings')}
                </Link>
              </Button>
            </>
          }
        />
      ) : !sonarrEnabled ? (
        <LibraryDetailStatePanel
          title={t('library.series.disabledTitle')}
          body={t('library.series.disabledBody')}
          actions={
            <Button variant="outline" size="sm" asChild>
              <Link to="/settings" search={{ tab: 'integrations', subtab: 'sonarr' }}>
                {t('library.controls.openSettings')}
              </Link>
            </Button>
          }
        />
      ) : detailQuery.isPending ? (
        <LibraryDetailSkeleton ariaLabel={t('library.seriesDetail.loading')} />
      ) : detailQuery.isError ? (
        <LibraryDetailStatePanel
          title={t('library.seriesDetail.errorTitle')}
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
                <Link to="/settings" search={{ tab: 'integrations', subtab: 'sonarr' }}>
                  {t('library.controls.openSettings')}
                </Link>
              </Button>
            </>
          }
        />
      ) : detail ? (
        <>
          <LibraryDetailHeader
            posterUrl={detail.series.posterUrl}
            title={detail.series.title}
            year={detail.series.year}
            sourceLabel="Sonarr"
            fallbackIcon="tv"
            meta={
              <>
                {statusLabel ? (
                  <>
                    <span>{statusLabel}</span>
                    <span aria-hidden>·</span>
                  </>
                ) : null}
                <span>
                  <Trans
                    i18nKey="library.seriesDetail.seasonsCount"
                    count={seasons.length}
                    components={{ data: <span className="data" /> }}
                  />
                </span>
                <span aria-hidden>·</span>
                <span>
                  <Trans
                    i18nKey="library.seriesDetail.episodesWithFile"
                    count={detail.coverage.total}
                    components={{ data: <span className="data" /> }}
                  />
                </span>
              </>
            }
            coverage={
              detail.notWanted ? (
                <>
                  <span className="text-[13px] font-medium text-muted-foreground">
                    {t('library.coverageNotWanted')}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {t('library.coverageNotWantedHint')}
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
                    <span>
                      {targetLangDisplay
                        ? t('library.seriesDetail.coverageFor', { lang: targetLangDisplay })
                        : t('library.seriesDetail.coverageGeneric')}
                    </span>
                    {detail.coverage.total > 0 ? (
                      <span className="text-primary">
                        <Trans
                          i18nKey="library.seriesDetail.coverageValue"
                          values={{
                            covered: detail.coverage.covered,
                            total: detail.coverage.total,
                            pct: coveragePct
                          }}
                          components={{ data: <span className="data" /> }}
                        />
                      </span>
                    ) : (
                      <span className="data text-muted-foreground">—</span>
                    )}
                  </span>
                  {detail.coverage.total > 0 ? (
                    <Progress value={coveragePct} className="h-1.5 w-36" />
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    {t('library.seriesDetail.forcedExcludedNote')}
                  </span>
                </>
              )
            }
            warnings={
              detail.coverage.warningsCount > 0 ? (
                <p className="inline-flex items-center gap-1.5 text-xs text-warning">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                  <span>
                    <Trans
                      i18nKey="library.seriesDetail.unreadableFoldersNote"
                      count={detail.coverage.warningsCount}
                      components={{ data: <span className="data" /> }}
                    />
                  </span>
                </p>
              ) : null
            }
            overview={detail.series.overview}
            path={detail.series.path}
          />

          {seasons.length === 0 ? (
            <LibraryDetailStatePanel
              title={t('library.seriesDetail.noEpisodesTitle')}
              body={t('library.seriesDetail.noEpisodesBody')}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card/92 px-3.5 py-3 backdrop-blur-md sm:px-4">
                <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
                  <span
                    className={cn(
                      'font-medium',
                      selectedCount > 0 ? 'text-foreground' : 'text-muted-foreground'
                    )}
                  >
                    {selectedCount === 0 ? (
                      t('library.seriesDetail.selectedNone')
                    ) : (
                      <Trans
                        i18nKey="library.seriesDetail.selectedCount"
                        count={selectedCount}
                        components={{ data: <span className="data" /> }}
                      />
                    )}
                  </span>
                  {selectedCount > 0 ? (
                    <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                      {t('library.seriesDetail.clearSelection')}
                    </Button>
                  ) : null}
                </div>

                <Button
                  variant="default"
                  disabled={selectedCount === 0}
                  onClick={handleTranslateSelected}
                  className="w-full sm:w-auto"
                >
                  <Languages aria-hidden />
                  <span>
                    {t('library.seriesDetail.translateSelected')}
                    {selectedCount > 0 ? (
                      <>
                        {' '}
                        <span className="data">({formatInt(selectedCount, i18n.language)})</span>
                      </>
                    ) : null}
                  </span>
                </Button>
              </div>

              <div className="grid gap-3">
                {seasons.map((season, idx) => {
                  const defaultCollapsed = idx > 0
                  const collapsed = collapsedOverrides[season.seasonNumber] ?? defaultCollapsed
                  return (
                    <SeasonPanel
                      key={season.seasonNumber}
                      season={season}
                      collapsed={collapsed}
                      targetLang={detail.targetLang}
                      selectedIds={selectedIds}
                      activeJobsByEpisodeId={activeJobsByEpisodeId}
                      probingTagKey={probingTagKey}
                      scrollContainerRef={pageRef}
                      onToggleCollapse={(num) => handleToggleCollapse(num, defaultCollapsed)}
                      onToggleSeason={handleToggleSeason}
                      onToggleEpisode={handleToggleEpisode}
                      onTranslateEpisode={handleTranslateEpisode}
                      onSubtitleClick={handleSubtitleClick}
                    />
                  )
                })}
              </div>

              <LibrarySubtitleLegend targetLang={detail.targetLang} />
            </>
          )}
        </>
      ) : null}
    </div>
  )
}
