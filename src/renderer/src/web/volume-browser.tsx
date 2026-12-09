import { useState, useSyncExternalStore } from 'react'
import {
  ArrowUp,
  Check,
  ChevronRight,
  FileText,
  FileVideo,
  Folder,
  HardDrive,
  Search
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { sourceKindOf } from '@shared/file-types'
import { nameMatches } from '@shared/name-match'
import type { VolumeEntry, VolumeShow } from '@shared/web-api'
import { FileName } from '@renderer/components/common/file-name'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { errorMessage } from '@renderer/i18n/error-message'
import { formatBytes } from '@renderer/lib/format'
import { useDebounced } from '@renderer/lib/use-debounced'
import { cn } from '@renderer/lib/utils'
import { pickBridge, type PickRequest, type PickResult } from './pick-bridge'
import { crumbsOf, useVolumeListing } from './volumes'

/** Last folder per kind of pick, for this tab: the next dialog opens where the last one ended. */
const lastFolder = new Map<string, string | null>()
const memoryKey = (r: PickRequest): string => (r.mode === 'files' ? `files:${r.kind}` : r.mode)

const showFor = (r: PickRequest): VolumeShow => (r.mode === 'files' ? r.kind : 'none')

/** Mounted once in the app (web UI only); renders the pick a dialog call is waiting for. */
export function VolumeBrowserHost(): React.JSX.Element | null {
  const pick = useSyncExternalStore(pickBridge.subscribe, pickBridge.current)
  if (!pick) return null
  return <VolumeBrowser key={pick.id} request={pick.request} onDone={pick.resolve} />
}

/**
 * The web UI's stand-in for the native open dialogs: a browser of the folders mounted on the
 * server (its mounted volumes). The server lists only what lies inside them and checks the
 * selection again when it arrives.
 */
export function VolumeBrowser({
  request,
  onDone
}: {
  request: PickRequest
  onDone: (result: PickResult) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [path, setPath] = useState<string | null>(lastFolder.get(memoryKey(request)) ?? null)
  const [selected, setSelected] = useState<string[]>([])
  const [filter, setFilter] = useState('')
  const term = filter.trim()
  const show = showFor(request)
  const full = useVolumeListing(path, show)
  // The local filter only sees what the server listed: past its cap, the server searches too.
  const serverQuery = useDebounced(full.data?.truncated ? term : '', 300)
  const searched = useVolumeListing(path, show, serverQuery, serverQuery !== '')
  const listing = serverQuery && searched.data ? searched : full
  const searching =
    full.data?.truncated === true && term !== '' && (serverQuery !== term || searched.isFetching)
  const data = listing.data
  const multiple = request.mode === 'files' && request.multiple
  const entries = term
    ? (data?.entries.filter((e) => nameMatches(e.name, term)) ?? [])
    : (data?.entries ?? [])

  const go = (to: string | null): void => {
    setPath(to)
    setSelected([])
    setFilter('')
  }
  const finish = (result: PickResult): void => {
    lastFolder.set(memoryKey(request), path)
    onDone(result)
  }

  const files = entries.filter((e) => e.kind === 'file')
  const toggle = (entry: VolumeEntry): void => {
    if (!multiple) return setSelected([entry.path])
    setSelected((s) =>
      s.includes(entry.path) ? s.filter((p) => p !== entry.path) : [...s, entry.path]
    )
  }
  const allSelected = files.length > 0 && files.every((f) => selected.includes(f.path))

  const title =
    request.mode === 'files'
      ? multiple
        ? t('volumes.title.files')
        : t(`volumes.title.${request.kind}`)
      : t(`volumes.title.${request.mode}`)

  // Outputs are saved next to the source: a read-only folder would only fail later, at the job.
  const readOnly = data?.path != null && !data.writable
  const canChoose = request.mode === 'files' ? selected.length > 0 : data?.path != null
  const singleFileSelected = request.mode === 'files' && !multiple && selected.length === 1
  const selectedFileName = singleFileSelected
    ? (data?.entries.find((e) => e.path === selected[0])?.name ?? null)
    : null
  const choose = (): void => {
    if (!canChoose) return
    finish(request.mode === 'files' ? selected : data!.path)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && finish(null)}>
      <DialogContent
        title={title}
        description={t('volumes.body')}
        // A column held inside the dialog's max height: only the listing scrolls, so the footer
        // (Cancel / Choose) stays in view on short screens instead of a nested double scroll.
        className="flex w-[min(48rem,calc(100vw-2rem))] flex-col overflow-hidden"
      >
        <nav
          aria-label={t('volumes.roots')}
          className="flex shrink-0 flex-wrap items-center gap-0.5"
        >
          <Button
            variant="ghost"
            size="sm"
            onClick={() => go(null)}
            aria-current={path === null ? 'location' : undefined}
          >
            <HardDrive aria-hidden />
            {t('volumes.roots')}
          </Button>
          {data?.root && data.path
            ? crumbsOf(data.root, data.path).map((c, i, all) => (
                <span key={c.path} className="flex max-w-full min-w-0 items-center gap-0.5">
                  <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
                  <Button
                    variant="ghost"
                    size="sm"
                    // A root can be a long absolute path: it wraps instead of widening the dialog.
                    className="data h-auto min-h-7 min-w-0 shrink py-1 text-left break-all whitespace-normal"
                    aria-current={i === all.length - 1 ? 'location' : undefined}
                    onClick={() => go(c.path)}
                  >
                    {c.name}
                  </Button>
                </span>
              ))
            : null}
        </nav>

        <div className="relative shrink-0">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={t('volumes.filter')}
            placeholder={t('volumes.filter')}
            className="pl-8"
          />
        </div>

        <div
          data-testid="volume-listing"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-y sm:max-h-[50dvh]"
        >
          {listing.isPending ? (
            <p role="status" className="px-2 py-3 text-sm text-muted-foreground">
              {t('volumes.loading')}
            </p>
          ) : listing.isError ? (
            <p role="alert" className="px-2 py-3 text-sm text-destructive">
              {errorMessage(listing.error)}
            </p>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead className="sr-only">
                <tr>
                  <th scope="col">
                    {t('volumes.name')} · {t('volumes.size')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data!.path !== null ? (
                  <tr>
                    <td>
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-muted-foreground hover:bg-accent hover:text-foreground sm:min-h-0"
                        onClick={() => go(data!.parent)}
                      >
                        <ArrowUp aria-hidden className="size-4" />
                        {t('volumes.parent')}
                      </button>
                    </td>
                  </tr>
                ) : null}
                {multiple && files.length > 1 ? (
                  <tr>
                    <td className="px-2 py-1.5">
                      <label className="flex min-h-11 items-center gap-2 text-muted-foreground sm:min-h-0">
                        <Checkbox
                          checked={allSelected}
                          onCheckedChange={(v) =>
                            setSelected(v === true ? files.map((f) => f.path) : [])
                          }
                        />
                        {t('volumes.selectAll')}
                      </label>
                    </td>
                  </tr>
                ) : null}
                {entries.map((entry) => (
                  <EntryRow
                    key={entry.path}
                    entry={entry}
                    multiple={multiple}
                    selected={selected.includes(entry.path)}
                    size={entry.size === undefined ? null : formatBytes(entry.size, i18n.language)}
                    onOpen={() => go(entry.path)}
                    onToggle={() => toggle(entry)}
                    onChoose={() => finish([entry.path])}
                  />
                ))}
              </tbody>
            </table>
          )}
          {data && !entries.length ? (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {searching
                ? t('volumes.searching')
                : term
                  ? t('volumes.noMatch', { query: term })
                  : data.path === null
                    ? t('volumes.noRoots')
                    : show === 'none'
                      ? t('volumes.emptyFolders')
                      : t('volumes.emptyFiles')}
            </p>
          ) : null}
          {data?.truncated ? (
            <p className="px-2 py-2 text-xs text-muted-foreground">
              {t('volumes.truncated', { count: data.entries.length })}
              {term ? null : ` ${t('volumes.filterHint')}`}
            </p>
          ) : null}
        </div>

        <DialogFooter className="shrink-0 flex-wrap items-center">
          <p
            className={cn(
              'mr-auto min-w-0 max-w-full text-sm',
              readOnly ? 'text-warning' : 'text-muted-foreground'
            )}
          >
            {readOnly ? (
              t('volumes.readOnly')
            ) : multiple && selected.length ? (
              t('volumes.selected', { count: selected.length })
            ) : selectedFileName ? (
              <span className="data block truncate text-xs text-foreground sm:hidden">
                {selectedFileName}
              </span>
            ) : null}
          </p>
          <Button variant="ghost" onClick={() => finish(null)}>
            {t('volumes.cancel')}
          </Button>
          <Button
            variant="default"
            disabled={!canChoose}
            data-highlighted={singleFileSelected || undefined}
            className={cn(
              singleFileSelected &&
                'ring-2 ring-primary/60 ring-offset-2 ring-offset-card sm:ring-0 sm:ring-offset-0'
            )}
            onClick={choose}
          >
            {request.mode !== 'files'
              ? t('volumes.chooseFolder')
              : multiple
                ? t('volumes.chooseFiles', { count: selected.length })
                : t('volumes.choose')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EntryRow({
  entry,
  multiple,
  selected,
  size,
  onOpen,
  onToggle,
  onChoose
}: {
  entry: VolumeEntry
  multiple: boolean
  selected: boolean
  size: string | null
  onOpen: () => void
  onToggle: () => void
  onChoose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const rowClass =
    'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left sm:min-h-0'
  const name = <FileName text={entry.name} className="data min-w-0" />

  if (entry.kind === 'folder')
    return (
      <tr>
        <td>
          <button
            type="button"
            className={cn(rowClass, 'hover:bg-accent')}
            aria-label={t('volumes.open', { name: entry.name })}
            onClick={onOpen}
          >
            <Folder aria-hidden className="size-4 shrink-0 text-violet" />
            {name}
          </button>
        </td>
      </tr>
    )

  const Icon = sourceKindOf(entry.name) === 'video' ? FileVideo : FileText
  const details = (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      {name}
      {size ? (
        <span className="data shrink-0 text-xs whitespace-nowrap text-muted-foreground sm:w-20 sm:text-right">
          {size}
        </span>
      ) : null}
    </span>
  )
  return (
    <tr className={cn(selected && 'bg-primary-soft/50')}>
      <td>
        {multiple ? (
          <label className={cn(rowClass, 'cursor-pointer hover:bg-accent')}>
            <Checkbox checked={selected} onCheckedChange={onToggle} />
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            {details}
          </label>
        ) : (
          <button
            type="button"
            aria-pressed={selected}
            className={cn(rowClass, 'hover:bg-accent')}
            onClick={onToggle}
            onDoubleClick={onChoose}
          >
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            {details}
            {selected ? (
              <Check aria-hidden className="size-4 shrink-0 text-primary sm:hidden" />
            ) : null}
          </button>
        )}
      </td>
    </tr>
  )
}
