import { Fragment, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { BrushCleaning, Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Job } from '@shared/ipc-contract'
import { JobDetail } from '@renderer/components/jobs/job-detail'
import { usePageBackdrop } from '@renderer/components/media/backdrop-context'
import { Dialog, DialogContent } from '@renderer/components/ui/dialog'
import { Button } from '@renderer/components/ui/button'
import { HelpTip } from '@renderer/components/ui/help-tip'
import { Tooltip } from '@renderer/components/ui/popover'
import {
  CLEARABLE_STATUSES,
  matchesFilter,
  useClearCompletedJobs,
  useJobs,
  type QueueFilter
} from '@renderer/data/jobs'
import { useBatches } from '@renderer/data/batches'
import { errorMessage } from '@renderer/i18n/error-message'
import { usePageState } from '@renderer/lib/page-state'
import { cn } from '@renderer/lib/utils'
import { BatchRow } from './batch-row'
import { JobRow, ROW_BUTTON } from './job-row'
import { batchView, queueEntries } from './queue-cells'

/** Content width (px) from which the detail sits beside the list; narrower, it is a drawer. */
const SIDE_BY_SIDE_MIN = 832

const FILTERS: readonly QueueFilter[] = ['all', 'active', 'attention', 'done']
const COLUMNS = [
  ['episode', ''],
  ['status', 'w-32 @lg:w-44'],
  ['lines', 'hidden w-28 text-right @2xl:table-cell'],
  ['cost', 'hidden w-28 text-right @md:table-cell'],
  ['time', 'hidden w-24 text-right @2xl:table-cell']
] as const

/** Arrow keys, Home and End move between the rows' main buttons (the table is one tab stop per row). */
function moveFocus(e: KeyboardEvent<HTMLTableSectionElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(e.key)) return
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(`[${ROW_BUTTON}]`)]
  const at = items.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? items.length - 1
        : Math.min(items.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))
  items[next]?.focus()
}

/**
 * Workspace queue: every job is one row (episode, status, lines, cost, time); the selected job
 * (`?job=`) opens in a panel on the right, so the table stays in view.
 */
/**
 * Jobs that appeared after the queue first loaded (to fade their rows in once). The ones already
 * there when the page opens, or shown again by a filter, do not animate.
 */
function useArrivals(jobs: readonly Job[] | undefined): (id: string) => boolean {
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null)
  // Only the latest arrivals: a row reads it at mount, so a later remount (filter) stays still.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  if (jobs && (known === null || jobs.some((j) => !known.has(j.id)))) {
    const ids = jobs.map((j) => j.id)
    setKnown(new Set([...(known ?? []), ...ids]))
    if (known) setFresh(new Set(ids.filter((id) => !known.has(id))))
  }
  return (id) => fresh.has(id)
}

export function QueuePage(): React.JSX.Element {
  const { t } = useTranslation()
  const data = useJobs().data
  const jobs = data ?? []
  const arrived = useArrivals(data)
  const { job: selected } = useSearch({ from: '/shell/queue' })
  const navigate = useNavigate({ from: '/queue' })
  const [filter, setFilter] = useState<QueueFilter>('all')
  const list = jobs.filter((j) => matchesFilter(j, filter))
  const entries = queueEntries(list)
  const batches = useBatches()
  // Only what the user chose; a batch never touched follows `batchView`'s default.
  const [chosen, setChosen] = usePageState<Readonly<Record<string, 'closed' | 'all'>>>(
    'queue.batchView',
    {}
  )
  const choose = useCallback(
    (id: string, view: 'closed' | 'all') => setChosen((m) => ({ ...m, [id]: view })),
    [setChosen]
  )
  const current = jobs.find((j) => j.id === selected)
  const select = useCallback(
    (id: string | undefined): void => void navigate({ search: { job: id }, replace: true }),
    [navigate]
  )
  usePageBackdrop(current?.media?.backdropUrl)
  const clear = useClearCompletedJobs()
  const clearableCount = jobs.filter((j) => CLEARABLE_STATUSES.has(j.status)).length
  const clearDone = (): void =>
    clear.mutate(undefined, {
      onSuccess: ({ removed }) => {
        if (current && removed.includes(current.id)) select(undefined)
        toast.success(t('queue.cleared', { count: removed.length }))
      },
      onError: (e) => toast.error(errorMessage(e))
    })

  const root = useRef<HTMLDivElement>(null)
  // Unmeasured (first paint, tests) counts as wide.
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0
      if (w > 0) setWide(w >= SIDE_BY_SIDE_MIN)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The list beside the open detail: narrow, so rows show only what is needed.
  const compact = !!current && wide

  const detail = current ? (
    <JobDetail
      key={current.id}
      id={current.id}
      onRemoved={() => select(undefined)}
      onRetranslated={(next) => {
        // The new job is queued: a status filter could hide it.
        setFilter('all')
        select(next.id)
      }}
    />
  ) : null

  return (
    <div ref={root} className="flex h-full min-h-0">
      <section
        className={cn(
          'flex min-w-0 flex-col p-3',
          compact ? 'w-[24rem] max-w-[45%] shrink-0' : 'flex-1'
        )}
      >
        <div className="flex max-h-full min-h-0 flex-col self-stretch overflow-hidden rounded-md border bg-card/92">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2">
            <div
              className="flex flex-1 flex-wrap gap-1 text-xs"
              role="tablist"
              aria-label={t('queue.list')}
            >
              {FILTERS.map((f) => {
                const count = jobs.filter((j) => matchesFilter(j, f)).length
                return (
                  <button
                    key={f}
                    type="button"
                    role="tab"
                    aria-selected={filter === f}
                    onClick={() => setFilter(f)}
                    className={cn(
                      'inline-flex min-h-9 items-center rounded-md px-2.5 py-1 whitespace-nowrap sm:min-h-0 sm:px-1.5 [@media(pointer:coarse)]:min-h-9',
                      filter === f
                        ? 'bg-accent font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {t(`queue.filters.${f}`)}
                    {count > 0 && f !== 'all' ? (
                      <span
                        className={cn(
                          'data ml-1',
                          f === 'attention' &&
                            'rounded-md bg-warning/15 px-1.5 py-0.5 font-semibold text-warning'
                        )}
                      >
                        {count}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1">
                <Tooltip content={t('queue.clearDoneHint')}>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 sm:h-8"
                    disabled={clearableCount === 0 || clear.isPending}
                    onClick={clearDone}
                  >
                    <BrushCleaning aria-hidden />
                    {t('queue.clearDone')}
                  </Button>
                </Tooltip>
                <HelpTip className="[@media(min-width:640px)_and_(hover:hover)]:hidden">
                  {t('queue.clearDoneHint')}
                </HelpTip>
              </span>
              <Button variant="outline" size="sm" className="h-9 sm:h-8" asChild>
                <Link to="/translate">
                  <Plus />
                  {t('queue.new')}
                </Link>
              </Button>
            </div>
          </div>
          {list.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t(`queue.empty.${filter}`)}</p>
          ) : (
            <div className="@container min-h-0 flex-1 overflow-y-auto">
              <table className="w-full table-fixed border-collapse" aria-label={t('queue.list')}>
                <thead className="sticky top-0 z-10 bg-card text-left text-xs text-muted-foreground">
                  <tr className="h-8 border-b">
                    {COLUMNS.map(([key, cls]) => (
                      <th
                        key={key}
                        scope="col"
                        className={cn('px-2 font-medium first:px-3 last:px-3', cls)}
                      >
                        {t(`queue.columns.${key}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody onKeyDown={moveFocus}>
                  {entries.map((e) => {
                    if (e.kind === 'job')
                      return (
                        <JobRow
                          key={e.job.id}
                          job={e.job}
                          selected={e.job.id === selected}
                          onSelect={select}
                          enter={arrived(e.job.id)}
                          compact={compact}
                        />
                      )
                    const { view, shown, hidden } = batchView(e.jobs, chosen[e.id], selected)
                    return (
                      <Fragment key={e.id}>
                        <BatchRow
                          id={e.id}
                          batch={batches.get(e.id)}
                          jobs={jobs.filter((j) => j.batchId === e.id)}
                          expanded={view !== 'closed'}
                          onToggle={(id) => choose(id, view === 'closed' ? 'all' : 'closed')}
                        />
                        {shown.map((j) => (
                          <JobRow
                            key={j.id}
                            job={j}
                            nested
                            compact={compact}
                            selected={j.id === selected}
                            onSelect={select}
                            enter={arrived(j.id)}
                          />
                        ))}
                        {hidden > 0 ? (
                          <tr className="border-b">
                            {/* One cell per column: a colspan would count the hidden ones. */}
                            {COLUMNS.map(([key, cls], i) =>
                              i === 0 ? (
                                <td key={key} className="py-1 pr-3 pl-5 @sm:pl-9">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 px-2 text-xs text-muted-foreground sm:h-7"
                                    onClick={() => choose(e.id, 'all')}
                                  >
                                    {t('queue.showAll', { count: e.jobs.length })}
                                  </Button>
                                </td>
                              ) : (
                                <td key={key} className={cls} />
                              )
                            )}
                          </tr>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {current ? null : (
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">{t('queue.select')}</p>
          )}
        </div>
      </section>
      {compact ? (
        <aside aria-label={t('queue.detail')} className="relative min-w-0 flex-1 overflow-y-auto">
          <div className="relative p-3">
            <div className="rounded-md border bg-card/92 p-4">
              <div className="mb-2 flex justify-end">
                <Button variant="ghost" size="sm" onClick={() => select(undefined)}>
                  <X />
                  {t('actions.close')}
                </Button>
              </div>
              {detail}
            </div>
          </div>
        </aside>
      ) : null}
      <Dialog open={!!current && !wide} onOpenChange={(open) => !open && select(undefined)}>
        <DialogContent
          title={t('queue.detail')}
          className="top-0 right-0 left-auto h-dvh max-h-none w-[min(28rem,100vw)] translate-x-0 translate-y-0 content-start rounded-none border-y-0 border-r-0 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          {detail}
        </DialogContent>
      </Dialog>
    </div>
  )
}
