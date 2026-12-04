import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, RefreshCw, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SeriesCoverage, SonarrLibrarySeriesItem } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useIntegration } from '@renderer/data/integrations'
import { useJobs } from '@renderer/data/jobs'
import { useRefreshSonarrSeries, useSonarrSeries } from '@renderer/data/library'
import { useSettings } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { formatInt } from '@renderer/lib/format'
import { languageName } from '@renderer/lib/languages'
import { matchActiveSeriesJobs, type ActiveLibraryJobState } from '@renderer/lib/library-jobs'
import { cn } from '@renderer/lib/utils'
import {
  collectTargetLangOptions,
  computeVirtualWindow,
  countIncompleteSeries,
  filterAndSortSeries,
  type SeriesSortField,
  type SortDirection
} from './series-list'

const ROW_HEIGHT = 44
const OVERSCAN = 8
const DEFAULT_TARGET_VALUE = '__default__'
const PRIORITIZE_DEBOUNCE_MS = 80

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
    return (
      <span
        className="inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap text-muted-foreground"
        title={t('library.controls.computing')}
      >
        <span className="h-2.5 w-9.5 rounded-md bg-muted" aria-hidden />
        <span>{t('library.controls.computing')}</span>
      </span>
    )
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
  const { t } = useTranslation()
  const originalLang = item.audioLanguage ? languageName(item.audioLanguage, lang) : '—'
  const targetLangTitle = item.targetLang ? languageName(item.targetLang, lang) : undefined

  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      tabIndex={0}
      data-series-id={item.id}
      style={{ top: `${topPx}px`, height: `${ROW_HEIGHT}px` }}
      onClick={() => onOpen(item.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen(item.id)
        }
      }}
      className={cn(
        GRID_COLUMNS,
        'absolute inset-x-0 cursor-pointer border-b transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
      )}
    >
      <div role="cell" className="flex min-w-0 items-center gap-2">
        <span className="truncate text-[13px] font-medium text-foreground" title={item.title}>
          {item.title}
        </span>
        {activeJob === 'running' ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary-soft px-1.5 py-0.5 text-[11px] font-medium text-primary">
            <span className="size-1.5 rounded-full bg-primary" aria-hidden />
            {t('library.job.running')}
          </span>
        ) : activeJob === 'queued' ? (
          <span className="inline-flex shrink-0 items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {t('library.job.queued')}
          </span>
        ) : null}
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
    </div>
  )
})

function StatePanel({
  title,
  body,
  error = false,
  actions
}: {
  title: string
  body: string
  error?: boolean
  actions?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-1 flex-col items-start justify-center gap-2.5 px-6 py-8">
      <h2
        className={cn('text-[15px] font-semibold', error ? 'text-destructive' : 'text-foreground')}
      >
        {title}
      </h2>
      <p className="max-w-lg text-[13px] leading-relaxed text-muted-foreground">{body}</p>
      {actions ? <div className="mt-1 flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  )
}

export function SeriesPage(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const integration = useIntegration('sonarr')
  const settings = useSettings()
  const jobsQuery = useJobs()

  const sonarrEnabled = Boolean(integration.data?.enabled)

  const [search, setSearch] = useState('')
  const [selectedTargetLang, setSelectedTargetLang] = useState<string>(DEFAULT_TARGET_VALUE)
  const [onlyIncomplete, setOnlyIncomplete] = useState(false)
  const [sortBy, setSortBy] = useState<SeriesSortField>('title')
  const [sortDir, setSortDir] = useState<SortDirection>('asc')

  const targetLangOverride =
    selectedTargetLang === DEFAULT_TARGET_VALUE ? undefined : selectedTargetLang

  const seriesQuery = useSonarrSeries({
    targetLang: targetLangOverride,
    enabled: sonarrEnabled
  })
  const refreshMutation = useRefreshSonarrSeries()

  const searchInputRef = useRef<HTMLInputElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [scrollState, setScrollState] = useState<{ scrollTop: number; height: number }>({
    scrollTop: 0,
    height: 0
  })

  useEffect(() => {
    const el = scrollerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateHeight = (): void => {
      const h = el.clientHeight
      if (h > 0) {
        setScrollState((prev) => (prev.height === h ? prev : { ...prev, height: h }))
      }
    }
    updateHeight()
    const ro = new ResizeObserver(updateHeight)
    ro.observe(el)
    return () => ro.disconnect()
  }, [seriesQuery.data])

  const rafRef = useRef<number | null>(null)
  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null
      const el = scrollerRef.current
      if (!el) return
      const nextTop = el.scrollTop
      const nextHeight = el.clientHeight
      setScrollState((prev) =>
        prev.scrollTop === nextTop && prev.height === nextHeight
          ? prev
          : { scrollTop: nextTop, height: nextHeight }
      )
    })
  }, [])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const resetScroll = useCallback(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0
    setScrollState((prev) => (prev.scrollTop === 0 ? prev : { ...prev, scrollTop: 0 }))
  }, [])

  const items = useMemo(() => seriesQuery.data?.items ?? [], [seriesQuery.data?.items])

  const targetLangOptions = useMemo(
    () =>
      collectTargetLangOptions({
        favoriteLangs: settings.data?.['translation.targetLangs'] ?? [],
        defaultTargetLang:
          seriesQuery.data?.targetLang ?? settings.data?.['translation.defaultTargetLang'],
        items
      }),
    [settings.data, seriesQuery.data?.targetLang, items]
  )

  const filteredItems = useMemo(
    () =>
      filterAndSortSeries(items, {
        search,
        onlyIncomplete,
        sortBy,
        sortDir,
        locale: i18n.language
      }),
    [items, search, onlyIncomplete, sortBy, sortDir, i18n.language]
  )

  const activeJobsBySeriesId = useMemo(
    () => matchActiveSeriesJobs(items, jobsQuery.data ?? []),
    [items, jobsQuery.data]
  )

  const incompleteCount = useMemo(() => countIncompleteSeries(items), [items])

  const windowSlice = useMemo(
    () =>
      computeVirtualWindow({
        total: filteredItems.length,
        scrollTop: scrollState.scrollTop,
        viewportHeight: scrollState.height,
        rowHeight: ROW_HEIGHT,
        overscan: OVERSCAN
      }),
    [filteredItems.length, scrollState.scrollTop, scrollState.height]
  )

  const visiblePendingIds = useMemo(() => {
    const ids: number[] = []
    for (let i = windowSlice.visStart; i < windowSlice.visEnd; i++) {
      const item = filteredItems[i]
      if (item?.coverage.state === 'pending') ids.push(item.id)
    }
    return ids
  }, [filteredItems, windowSlice.visStart, windowSlice.visEnd])

  const visiblePendingKey = visiblePendingIds.join(',')
  useEffect(() => {
    if (!sonarrEnabled || visiblePendingIds.length === 0) return
    const timer = setTimeout(() => {
      void window.api.library.sonarrPrioritize(visiblePendingIds).catch(() => undefined)
    }, PRIORITIZE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [sonarrEnabled, visiblePendingKey, visiblePendingIds])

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

  const handleTableKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const key = e.key
      if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return
      const activeEl = document.activeElement as HTMLElement | null
      const idAttr = activeEl?.getAttribute('data-series-id')
      if (!idAttr) return
      const idx = filteredItems.findIndex((item) => String(item.id) === idAttr)
      if (idx < 0) return
      e.preventDefault()

      const nextIdx =
        key === 'Home'
          ? 0
          : key === 'End'
            ? filteredItems.length - 1
            : Math.min(filteredItems.length - 1, Math.max(0, idx + (key === 'ArrowDown' ? 1 : -1)))
      const nextItem = filteredItems[nextIdx]
      if (!nextItem) return

      const scroller = scrollerRef.current
      if (scroller) {
        const targetTop = nextIdx * ROW_HEIGHT
        const viewHeight = scroller.clientHeight || 600
        let nextScrollTop = scroller.scrollTop
        if (targetTop < scroller.scrollTop) {
          nextScrollTop = targetTop
          scroller.scrollTop = nextScrollTop
        } else if (targetTop + ROW_HEIGHT > scroller.scrollTop + viewHeight) {
          nextScrollTop = targetTop + ROW_HEIGHT - viewHeight
          scroller.scrollTop = nextScrollTop
        }
        setScrollState((prev) =>
          prev.scrollTop === nextScrollTop ? prev : { ...prev, scrollTop: nextScrollTop }
        )
      }

      window.requestAnimationFrame(() => {
        scrollerRef.current
          ?.querySelector<HTMLElement>(`[data-series-id="${nextItem.id}"]`)
          ?.focus()
      })
    },
    [filteredItems]
  )

  const isRefreshing = refreshMutation.isPending
  const isFiltered = search.trim() !== '' || onlyIncomplete
  const resolvedCount = items.filter((item) => item.coverage.state !== 'pending').length
  const showControls =
    sonarrEnabled && !seriesQuery.isError && !seriesQuery.isPending && items.length > 0

  const headerCountText = (() => {
    if (!sonarrEnabled || seriesQuery.isError || seriesQuery.isPending) return null
    if (isFiltered) {
      return t('library.series.filteredCount', {
        shown: filteredItems.length,
        total: items.length
      })
    }
    return t('library.series.count', { count: items.length })
  })()

  return (
    <div className="flex h-full min-h-0 flex-col p-3">
      <section
        aria-labelledby="series-page-title"
        className="@container flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border bg-card/92"
      >
        <div className="flex shrink-0 flex-col gap-2.5 border-b px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-baseline gap-2.5">
              <h1 id="series-page-title" className="text-[15px] font-semibold text-foreground">
                {t('pages.series.title')}
              </h1>
              {headerCountText ? (
                <span className="data text-xs text-muted-foreground">{headerCountText}</span>
              ) : null}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-8"
              disabled={!sonarrEnabled || isRefreshing}
              onClick={handleRefresh}
            >
              <RefreshCw className={cn('size-3.5', isRefreshing && 'animate-spin')} aria-hidden />
              {isRefreshing ? t('library.controls.refreshing') : t('library.controls.refresh')}
            </Button>
          </div>

          {showControls ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[190px] max-w-[340px] flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    resetScroll()
                  }}
                  placeholder={t('library.controls.searchPlaceholder')}
                  aria-label={t('library.controls.searchLabel')}
                  className="h-8 pr-7 pl-8 text-[13px]"
                />
                {search ? (
                  <button
                    type="button"
                    aria-label={t('library.controls.clearSearch')}
                    onClick={() => {
                      setSearch('')
                      resetScroll()
                      searchInputRef.current?.focus()
                    }}
                    className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                ) : null}
              </div>

              <Select
                value={selectedTargetLang}
                onValueChange={(v) => {
                  setSelectedTargetLang(v)
                  resetScroll()
                }}
              >
                <SelectTrigger
                  className="h-8 w-auto min-w-[156px] bg-background/60 px-2.5 text-xs"
                  aria-label={t('library.controls.targetLangLabel')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_TARGET_VALUE}>
                    {t('library.controls.targetLangDefault')}
                  </SelectItem>
                  {targetLangOptions.map((lang) => (
                    <SelectItem key={lang} value={lang}>
                      {t('library.controls.targetLangValue', { lang })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <button
                type="button"
                aria-pressed={onlyIncomplete}
                title={t('library.series.incompleteHint')}
                onClick={() => {
                  setOnlyIncomplete((prev) => !prev)
                  resetScroll()
                }}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                  onlyIncomplete
                    ? 'border-primary/45 bg-primary-soft text-primary'
                    : 'border-border bg-background/55 text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <span>{t('library.series.incomplete')}</span>
                <span className="data text-[11px] opacity-85">
                  {formatInt(incompleteCount, i18n.language)}
                </span>
              </button>

              <div className="ml-auto flex items-center gap-1">
                <Select
                  value={sortBy}
                  onValueChange={(v) => {
                    setSortBy(v as SeriesSortField)
                    resetScroll()
                  }}
                >
                  <SelectTrigger
                    className="h-8 w-auto min-w-[120px] bg-background/60 px-2.5 text-xs"
                    aria-label={t('library.controls.sortBy')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="title">{t('library.controls.sortTitle')}</SelectItem>
                    <SelectItem value="added">{t('library.controls.sortAdded')}</SelectItem>
                    <SelectItem value="year">{t('library.controls.sortYear')}</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-8"
                  aria-label={
                    sortDir === 'asc'
                      ? t('library.controls.sortAsc')
                      : t('library.controls.sortDesc')
                  }
                  title={
                    sortDir === 'asc'
                      ? t('library.controls.sortAsc')
                      : t('library.controls.sortDesc')
                  }
                  onClick={() => {
                    setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
                    resetScroll()
                  }}
                >
                  {sortDir === 'asc' ? (
                    <ArrowUpNarrowWide className="size-3.5" aria-hidden />
                  ) : (
                    <ArrowDownWideNarrow className="size-3.5" aria-hidden />
                  )}
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {integration.isPending ? (
          <div className="flex flex-1 items-center px-6 py-8 text-sm text-muted-foreground">
            {t('library.series.loading')}
          </div>
        ) : integration.isError ? (
          <StatePanel
            title={t('library.series.errorTitle')}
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
          <StatePanel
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
        ) : seriesQuery.isError ? (
          <StatePanel
            title={t('library.series.errorTitle')}
            body={errorMessage(seriesQuery.error)}
            error
            actions={
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={seriesQuery.isFetching}
                  onClick={() => void seriesQuery.refetch()}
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
        ) : seriesQuery.isPending ? (
          <div className="flex flex-1 items-center px-6 py-8 text-sm text-muted-foreground">
            {t('library.series.loading')}
          </div>
        ) : items.length === 0 ? (
          <StatePanel
            title={t('library.series.emptyTitle')}
            body={t('library.series.emptyBody')}
            actions={
              <Button variant="outline" size="sm" disabled={isRefreshing} onClick={handleRefresh}>
                {t('library.controls.refresh')}
              </Button>
            }
          />
        ) : filteredItems.length === 0 ? (
          <StatePanel
            title={t('library.series.noMatchTitle')}
            body={t('library.series.noMatchBody')}
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch('')
                  setOnlyIncomplete(false)
                  resetScroll()
                }}
              >
                {t('library.controls.clearFilters')}
              </Button>
            }
          />
        ) : (
          <>
            <div
              ref={scrollerRef}
              onScroll={handleScroll}
              onKeyDown={handleTableKeyDown}
              role="table"
              aria-label={t('pages.series.title')}
              aria-rowcount={filteredItems.length}
              className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            >
              <div role="rowgroup" className="sticky top-0 z-10 bg-card">
                <div
                  role="row"
                  className={cn(
                    GRID_COLUMNS,
                    'h-8 border-b text-xs font-medium text-muted-foreground'
                  )}
                >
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
                  <div
                    role="columnheader"
                    className="hidden justify-self-center text-center @xl:block"
                  >
                    {t('library.series.cols.targetLang')}
                  </div>
                  <div role="columnheader" className="justify-self-end text-right">
                    {t('library.series.cols.coverage')}
                  </div>
                </div>
              </div>

              <div
                role="rowgroup"
                className="relative w-full"
                style={{ height: `${filteredItems.length * ROW_HEIGHT}px` }}
              >
                {filteredItems
                  .slice(windowSlice.startIdx, windowSlice.endIdx)
                  .map((item, offset) => {
                    const idx = windowSlice.startIdx + offset
                    return (
                      <SeriesRow
                        key={item.id}
                        item={item}
                        topPx={idx * ROW_HEIGHT}
                        rowIndex={idx + 2}
                        activeJob={activeJobsBySeriesId.get(item.id)}
                        lang={i18n.language}
                        onOpen={openSeries}
                      />
                    )
                  })}
              </div>
            </div>

            <div className="flex shrink-0 items-center justify-between gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
              <span>{t('library.series.footer')}</span>
              {resolvedCount < items.length ? (
                <span className="data">
                  {t('library.controls.computingFooter', {
                    done: resolvedCount,
                    total: items.length
                  })}
                </span>
              ) : null}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
