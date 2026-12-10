import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Job } from '@shared/ipc-contract'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { DeleteConfirmDialog } from '@renderer/components/jobs/delete-confirm-dialog'
import { JobDetail } from '@renderer/components/jobs/job-detail'
import { usePageBackdrop } from '@renderer/components/media/backdrop-context'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  useDeleteHistoryJob,
  useJobHistory,
  type HistoryStatusFilter
} from '@renderer/data/job-history'
import { errorMessage } from '@renderer/i18n/error-message'
import { baseName } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/use-debounced'
import { cn } from '@renderer/lib/utils'
import { JobRow } from './job-row'
import { columnsFor, type HistoryFilterState } from './queue-cells'
import { QueueLayout } from './queue-layout'
import { moveFocus } from './row-focus'

const STATUSES: readonly HistoryStatusFilter[] = [
  'all',
  'completed',
  'completed-with-warnings',
  'failed',
  'cancelled'
]
const COLUMNS = columnsFor('history')
/** The Main accepts 1 to 200 characters of search. */
const MAX_SEARCH = 200

/**
 * Every finished job, archived or still in the Queue: searchable, filtered by outcome, a page at
 * a time. The table is the Queue's, in `history` mode; the detail is read-only and can delete.
 */
export function HistoryView({
  switcher,
  filters,
  onFilters,
  selected,
  onSelect
}: {
  switcher: ReactNode
  filters: HistoryFilterState
  onFilters: (next: HistoryFilterState) => void
  selected: string | undefined
  onSelect: (id: string | undefined) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const query = useDebounced(filters.text.trim(), 300)
  const history = useJobHistory({ status: filters.status, query })
  const jobs = history.data?.jobs
  const total = history.data?.total ?? 0
  const current = jobs?.find((j) => j.id === selected)
  usePageBackdrop(current?.media?.backdropUrl)
  const [toDelete, setToDelete] = useState<Job | null>(null)
  const del = useDeleteHistoryJob()
  const searching = filters.status !== 'all' || query !== ''

  const confirmDelete = (): void => {
    if (!toDelete) return
    const { id } = toDelete
    del.mutate(id, {
      onSuccess: () => {
        setToDelete(null)
        if (selected === id) onSelect(undefined)
        toast.success(t('history.deleted'))
      },
      onError: (e) => toast.error(errorMessage(e))
    })
  }
  const more = (): void =>
    void history.fetchNextPage().then((r) => {
      if (r.isError) toast.error(errorMessage(r.error))
    })

  const detail = selected ? (
    <JobDetail
      key={selected}
      id={selected}
      mode="history"
      onRemoved={() => onSelect(undefined)}
      onDelete={setToDelete}
      deleting={del.isPending}
    />
  ) : null

  return (
    <>
      <QueueLayout
        open={!!selected}
        onClose={() => onSelect(undefined)}
        detail={detail}
        list={(compact) => (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2">
              {switcher}
              <div
                className="flex flex-1 flex-wrap gap-1 text-xs"
                role="tablist"
                aria-label={t('history.statusLabel')}
              >
                {STATUSES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={filters.status === s}
                    onClick={() => onFilters({ ...filters, status: s })}
                    className={cn(
                      'inline-flex min-h-9 items-center rounded-md px-2.5 py-1 whitespace-nowrap sm:min-h-0 sm:px-1.5 [@media(pointer:coarse)]:min-h-9',
                      filters.status === s
                        ? 'bg-accent font-medium text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {t(`history.status.${s}`)}
                  </button>
                ))}
              </div>
              <Input
                type="search"
                value={filters.text}
                maxLength={MAX_SEARCH}
                onChange={(e) => onFilters({ ...filters, text: e.target.value })}
                aria-label={t('history.search')}
                placeholder={t('history.searchPlaceholder')}
                className="h-9 w-full sm:h-8 sm:w-56"
              />
            </div>
            {history.isPending ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                {t('history.loading')}
              </p>
            ) : history.isError && !jobs ? (
              <div role="alert" className="grid justify-items-start gap-2 p-4 text-sm">
                <p className="text-muted-foreground">{errorMessage(history.error)}</p>
                <Button variant="outline" size="sm" onClick={() => void history.refetch()}>
                  {t('actions.retry')}
                </Button>
              </div>
            ) : !jobs || jobs.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {t(searching ? 'history.noMatch' : 'history.empty')}
              </p>
            ) : (
              <div className="@container min-h-0 flex-1 overflow-y-auto">
                <table
                  className="w-full table-fixed border-collapse"
                  aria-label={t('history.list')}
                  aria-busy={history.isFetching}
                >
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
                    {jobs.map((job) => (
                      <JobRow
                        key={job.id}
                        job={job}
                        mode="history"
                        selected={job.id === selected}
                        onSelect={onSelect}
                        compact={compact}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {jobs && jobs.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
                <span className="data" aria-live="polite">
                  {t('history.shown', { shown: jobs.length, total })}
                </span>
                {history.hasNextPage ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={history.isFetchingNextPage}
                    onClick={more}
                  >
                    {t('history.more')}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      />
      <DeleteConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && !del.isPending && setToDelete(null)}
        title={t('history.confirm.title')}
        confirmLabel={t('history.confirm.delete')}
        pending={del.isPending}
        onConfirm={confirmDelete}
      >
        <p>{t('history.confirm.one')}</p>
        {toDelete ? (
          <MiddleTruncate
            text={baseName(toDelete.source)}
            title={toDelete.source}
            className="data text-xs"
          />
        ) : null}
      </DeleteConfirmDialog>
    </>
  )
}
