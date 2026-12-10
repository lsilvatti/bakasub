import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, RefreshCw, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Job } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useJobs } from '@renderer/data/jobs'
import { useSettings } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { formatInt } from '@renderer/lib/format'
import type { ActiveLibraryJobState } from '@renderer/lib/library-jobs'
import { cn } from '@renderer/lib/utils'
import {
  collectTargetLangOptions,
  computeVirtualWindow,
  countIncompleteItems,
  filterAndSortLibraryItems,
  type LibrarySortField,
  type SortDirection
} from './library-list'

export const LIBRARY_ROW_HEIGHT = 44
export const LIBRARY_DEFAULT_TARGET_VALUE = '__default__'
const OVERSCAN = 8
const PRIORITIZE_DEBOUNCE_MS = 80

export interface LibraryListItemBase {
  id: number
  title: string
  year: number
  added: string | null
  targetLang?: string | null
  coverage: { state: string }
}

export function LibraryActiveJobBadge({
  state
}: {
  state: ActiveLibraryJobState | undefined
}): React.JSX.Element | null {
  const { t } = useTranslation()
  if (state === 'running') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-primary-soft px-1.5 py-0.5 text-[11px] font-medium text-primary">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden />
        {t('library.job.running')}
      </span>
    )
  }
  if (state === 'queued') {
    return (
      <span className="inline-flex shrink-0 items-center rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
        {t('library.job.queued')}
      </span>
    )
  }
  return null
}

/**
 * Bazarr has no language profile for the title: quiet text, no bar or mark. The tooltip says why
 * and where to change it; the same sentence is read by screen readers.
 */
export function LibraryNotWantedCell(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className="text-xs whitespace-nowrap text-muted-foreground"
      title={t('library.coverageNotWantedHint')}
    >
      {t('library.coverageNotWanted')}
      <span className="sr-only">. {t('library.coverageNotWantedHint')}</span>
    </span>
  )
}

/**
 * Coverage not resolved yet. While the backend is computing it reads "Checking…"; once nothing
 * is computing (e.g. the worker stopped on an auth error) it shows "—" instead of a fake progress.
 */
export function LibraryPendingCell({ computing }: { computing: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  if (!computing) {
    return (
      <span
        className="data text-xs text-muted-foreground"
        title={t('library.controls.notComputed')}
      >
        —
      </span>
    )
  }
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

export function LibraryStatePanel({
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
    <div className="flex flex-1 flex-col items-start justify-center gap-2.5 px-4 py-6 sm:px-6 sm:py-8">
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

export function LibraryTableRow({
  itemId,
  topPx,
  rowIndex,
  gridClassName,
  onOpen,
  children
}: {
  itemId: number
  topPx: number
  rowIndex: number
  gridClassName: string
  onOpen: (id: number) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      tabIndex={0}
      data-library-item-id={itemId}
      style={{ top: `${topPx}px`, height: `${LIBRARY_ROW_HEIGHT}px` }}
      onClick={() => onOpen(itemId)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen(itemId)
        }
      }}
      className={cn(
        gridClassName,
        'absolute inset-x-0 cursor-pointer border-b transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
      )}
    >
      {children}
    </div>
  )
}

export interface LibraryListViewProps<TItem extends LibraryListItemBase> {
  integrationSubtab: 'sonarr' | 'radarr'
  titleId: string
  title: string
  integration: {
    enabled: boolean
    isPending: boolean
    isError: boolean
    error: unknown
    refetch: () => void
  }
  listQuery: {
    isPending: boolean
    isError: boolean
    isFetching: boolean
    error: unknown
    data: { targetLang: string | null; items: TItem[]; computing?: boolean } | undefined
    refetch: () => void
  }
  selectedTargetLang: string
  onTargetLangChange: (value: string) => void
  isRefreshing: boolean
  onRefresh: () => void
  onPrioritize: (ids: number[]) => void
  onOpenItem: (id: number) => void
  isIncomplete: (item: TItem) => boolean
  coverageRank: (item: TItem) => number | null
  matchActiveJobs: (
    items: readonly TItem[],
    jobs: readonly Job[]
  ) => Map<number, ActiveLibraryJobState>
  countLabel: (count: number) => string
  filteredCountLabel: (shown: number, total: number) => string
  incompleteLabel: string
  incompleteHint: string
  footerText: string
  loadingText: string
  disabledTitle: string
  disabledBody: string
  errorTitle: string
  emptyTitle: string
  emptyBody: string
  noMatchTitle: string
  noMatchBody: string
  gridColumnsClassName: string
  renderHeaderCells: () => React.ReactNode
  renderRow: (opts: {
    item: TItem
    topPx: number
    rowIndex: number
    activeJob: ActiveLibraryJobState | undefined
    lang: string
    computing: boolean
    onOpen: (id: number) => void
  }) => React.ReactNode
}

export function LibraryListView<TItem extends LibraryListItemBase>({
  integrationSubtab,
  titleId,
  title,
  integration,
  listQuery,
  selectedTargetLang,
  onTargetLangChange,
  isRefreshing,
  onRefresh,
  onPrioritize,
  onOpenItem,
  isIncomplete,
  coverageRank,
  matchActiveJobs,
  countLabel,
  filteredCountLabel,
  incompleteLabel,
  incompleteHint,
  footerText,
  loadingText,
  disabledTitle,
  disabledBody,
  errorTitle,
  emptyTitle,
  emptyBody,
  noMatchTitle,
  noMatchBody,
  gridColumnsClassName,
  renderHeaderCells,
  renderRow
}: LibraryListViewProps<TItem>): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const settings = useSettings()
  const jobsQuery = useJobs()

  const [search, setSearch] = useState('')
  const [onlyIncomplete, setOnlyIncomplete] = useState(false)
  const [sortBy, setSortBy] = useState<LibrarySortField>('title')
  const [sortDir, setSortDir] = useState<SortDirection>('asc')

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
  }, [listQuery.data])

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

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data?.items])

  const targetLangOptions = useMemo(
    () =>
      collectTargetLangOptions({
        favoriteLangs: settings.data?.['translation.targetLangs'] ?? [],
        defaultTargetLang:
          listQuery.data?.targetLang ?? settings.data?.['translation.defaultTargetLang'],
        items
      }),
    [settings.data, listQuery.data?.targetLang, items]
  )

  const filteredItems = useMemo(
    () =>
      filterAndSortLibraryItems(
        items,
        {
          search,
          onlyIncomplete,
          sortBy,
          sortDir,
          locale: i18n.language
        },
        isIncomplete,
        coverageRank
      ),
    [items, search, onlyIncomplete, sortBy, sortDir, i18n.language, isIncomplete, coverageRank]
  )

  const activeJobsByItemId = useMemo(
    () => matchActiveJobs(items, jobsQuery.data ?? []),
    [items, jobsQuery.data, matchActiveJobs]
  )

  const incompleteCount = useMemo(
    () => countIncompleteItems(items, isIncomplete),
    [items, isIncomplete]
  )

  const windowSlice = useMemo(
    () =>
      computeVirtualWindow({
        total: filteredItems.length,
        scrollTop: scrollState.scrollTop,
        viewportHeight: scrollState.height,
        rowHeight: LIBRARY_ROW_HEIGHT,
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
    if (!integration.enabled || visiblePendingIds.length === 0) return
    const timer = setTimeout(() => {
      onPrioritize(visiblePendingIds)
    }, PRIORITIZE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [integration.enabled, visiblePendingKey, visiblePendingIds, onPrioritize])

  const handleTableKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const key = e.key
      if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return
      const activeEl = document.activeElement as HTMLElement | null
      const idAttr = activeEl?.getAttribute('data-library-item-id')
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
        const targetTop = nextIdx * LIBRARY_ROW_HEIGHT
        const viewHeight = scroller.clientHeight || 600
        let nextScrollTop = scroller.scrollTop
        if (targetTop < scroller.scrollTop) {
          nextScrollTop = targetTop
          scroller.scrollTop = nextScrollTop
        } else if (targetTop + LIBRARY_ROW_HEIGHT > scroller.scrollTop + viewHeight) {
          nextScrollTop = targetTop + LIBRARY_ROW_HEIGHT - viewHeight
          scroller.scrollTop = nextScrollTop
        }
        setScrollState((prev) =>
          prev.scrollTop === nextScrollTop ? prev : { ...prev, scrollTop: nextScrollTop }
        )
      }

      window.requestAnimationFrame(() => {
        scrollerRef.current
          ?.querySelector<HTMLElement>(`[data-library-item-id="${nextItem.id}"]`)
          ?.focus()
      })
    },
    [filteredItems]
  )

  const isFiltered = search.trim() !== '' || onlyIncomplete
  const resolvedCount = items.filter((item) => item.coverage.state !== 'pending').length
  const computing = listQuery.data?.computing ?? false
  const showControls =
    integration.enabled && !listQuery.isError && !listQuery.isPending && items.length > 0

  const headerCountText = (() => {
    if (!integration.enabled || listQuery.isError || listQuery.isPending) return null
    if (isFiltered) {
      return filteredCountLabel(filteredItems.length, items.length)
    }
    return countLabel(items.length)
  })()

  return (
    <div className="flex h-full min-h-0 flex-col p-3">
      <section
        aria-labelledby={titleId}
        className="@container flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border bg-card/92"
      >
        <div className="flex shrink-0 flex-col gap-2.5 border-b px-3 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h1 id={titleId} className="text-[15px] font-semibold text-foreground">
                {title}
              </h1>
              {headerCountText ? (
                <span className="data text-xs text-muted-foreground">{headerCountText}</span>
              ) : null}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-9 sm:h-8"
              disabled={!integration.enabled || isRefreshing}
              onClick={onRefresh}
            >
              <RefreshCw className={cn('size-3.5', isRefreshing && 'animate-spin')} aria-hidden />
              {isRefreshing ? t('library.controls.refreshing') : t('library.controls.refresh')}
            </Button>
          </div>

          {showControls ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:min-w-[190px] sm:max-w-[340px] sm:flex-1">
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
                  className="h-9 pr-9 pl-8 text-[13px] sm:h-8 sm:pr-7"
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
                    className="absolute top-1/2 right-1 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground sm:right-1.5 sm:size-5"
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                ) : null}
              </div>

              <Select
                value={selectedTargetLang}
                onValueChange={(v) => {
                  onTargetLangChange(v)
                  resetScroll()
                }}
              >
                <SelectTrigger
                  className="h-9 min-w-0 flex-1 bg-background/60 px-2.5 text-xs sm:h-8 sm:w-auto sm:min-w-[156px] sm:flex-none"
                  aria-label={t('library.controls.targetLangLabel')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={LIBRARY_DEFAULT_TARGET_VALUE}>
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
                title={incompleteHint}
                onClick={() => {
                  setOnlyIncomplete((prev) => !prev)
                  resetScroll()
                }}
                className={cn(
                  'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:h-8 [@media(pointer:coarse)]:min-h-9',
                  onlyIncomplete
                    ? 'border-primary/45 bg-primary-soft text-primary'
                    : 'border-border bg-background/55 text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <span>{incompleteLabel}</span>
                <span className="data text-[11px] opacity-85">
                  {formatInt(incompleteCount, i18n.language)}
                </span>
              </button>

              <div className="flex w-full items-center gap-1 sm:ml-auto sm:w-auto">
                <Select
                  value={sortBy}
                  onValueChange={(v) => {
                    setSortBy(v as LibrarySortField)
                    resetScroll()
                  }}
                >
                  <SelectTrigger
                    className="h-9 min-w-0 flex-1 bg-background/60 px-2.5 text-xs sm:h-8 sm:w-auto sm:min-w-[120px] sm:flex-none"
                    aria-label={t('library.controls.sortBy')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="title">{t('library.controls.sortTitle')}</SelectItem>
                    <SelectItem value="added">{t('library.controls.sortAdded')}</SelectItem>
                    <SelectItem value="year">{t('library.controls.sortYear')}</SelectItem>
                    <SelectItem value="coverage">{t('library.controls.sortCoverage')}</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-9 sm:size-8"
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
            {loadingText}
          </div>
        ) : integration.isError ? (
          <LibraryStatePanel
            title={errorTitle}
            body={errorMessage(integration.error)}
            error
            actions={
              <>
                <Button variant="outline" size="sm" onClick={integration.refetch}>
                  {t('actions.retry')}
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link to="/settings" search={{ tab: 'integrations', subtab: integrationSubtab }}>
                    {t('library.controls.openSettings')}
                  </Link>
                </Button>
              </>
            }
          />
        ) : !integration.enabled ? (
          <LibraryStatePanel
            title={disabledTitle}
            body={disabledBody}
            actions={
              <Button variant="outline" size="sm" asChild>
                <Link to="/settings" search={{ tab: 'integrations', subtab: integrationSubtab }}>
                  {t('library.controls.openSettings')}
                </Link>
              </Button>
            }
          />
        ) : listQuery.isError ? (
          <LibraryStatePanel
            title={errorTitle}
            body={errorMessage(listQuery.error)}
            error
            actions={
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={listQuery.isFetching}
                  onClick={listQuery.refetch}
                >
                  {t('actions.retry')}
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link to="/settings" search={{ tab: 'integrations', subtab: integrationSubtab }}>
                    {t('library.controls.openSettings')}
                  </Link>
                </Button>
              </>
            }
          />
        ) : listQuery.isPending ? (
          <div className="flex flex-1 items-center px-6 py-8 text-sm text-muted-foreground">
            {loadingText}
          </div>
        ) : items.length === 0 ? (
          <LibraryStatePanel
            title={emptyTitle}
            body={emptyBody}
            actions={
              <Button variant="outline" size="sm" disabled={isRefreshing} onClick={onRefresh}>
                {t('library.controls.refresh')}
              </Button>
            }
          />
        ) : filteredItems.length === 0 ? (
          <LibraryStatePanel
            title={noMatchTitle}
            body={noMatchBody}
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
              aria-label={title}
              aria-rowcount={filteredItems.length}
              className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            >
              <div role="rowgroup" className="sticky top-0 z-10 bg-card">
                <div
                  role="row"
                  className={cn(
                    gridColumnsClassName,
                    'h-8 border-b text-xs font-medium text-muted-foreground'
                  )}
                >
                  {renderHeaderCells()}
                </div>
              </div>

              <div
                role="rowgroup"
                className="relative w-full"
                style={{ height: `${filteredItems.length * LIBRARY_ROW_HEIGHT}px` }}
              >
                {filteredItems
                  .slice(windowSlice.startIdx, windowSlice.endIdx)
                  .map((item, offset) => {
                    const idx = windowSlice.startIdx + offset
                    return renderRow({
                      item,
                      topPx: idx * LIBRARY_ROW_HEIGHT,
                      rowIndex: idx + 2,
                      activeJob: activeJobsByItemId.get(item.id),
                      lang: i18n.language,
                      computing,
                      onOpen: onOpenItem
                    })
                  })}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t px-3 py-2 text-xs text-muted-foreground">
              <span>{footerText}</span>
              {computing && resolvedCount < items.length ? (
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
