import { useState } from 'react'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Collapse } from '@renderer/components/common/collapse'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { TitleSearch } from '@renderer/components/media/title-search'
import { useMediaLookup } from '@renderer/data/media'
import { hasMp4WithoutText, skipProblem } from '@renderer/lib/skip-problem'
import { cn } from '@renderer/lib/utils'
import { editRow, useLooseText, useTrackText, type BatchCtx } from './batch-ctx'
import {
  hasSources,
  looseChoices,
  type BatchRow,
  type RowEdit,
  type RowProblem
} from './batch-rows'
import { workOf, retitle, type Work } from './works'

const LOOSE = 'loose:'
const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/**
 * Where a file is translated from: the video's text tracks and, when the folder has them, the
 * subtitle files next to it (listed apart, each tagged "Loose subtitle" with its file name).
 */
export function TrackSelect({
  row,
  onChange,
  className
}: {
  row: BatchRow
  onChange: (edit: RowEdit) => void
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const text = useTrackText()
  const looseText = useLooseText()
  const tracks = row.item.tracks ?? []
  const loose = looseChoices(row.item)
  const value = row.subtitle
    ? LOOSE + row.subtitle.path
    : row.trackId === null
      ? ''
      : String(row.trackId)
  const pick = (v: string): void => {
    if (!v.startsWith(LOOSE)) return onChange({ trackId: Number(v) })
    const l = loose.find((x) => x.path === v.slice(LOOSE.length))
    if (l) onChange({ subtitle: { path: l.path, ...(l.language ? { language: l.language } : {}) } })
  }
  const trackItems = tracks.map((tr) => (
    <SelectItem key={tr.id} value={String(tr.id)} disabled={tr.format === null}>
      #{tr.id} · {text(tr)}
    </SelectItem>
  ))
  return (
    <Select value={value} onValueChange={pick}>
      <SelectTrigger
        className={cn('h-8 w-full max-w-full text-xs sm:w-80', className)}
        aria-label={t('batch.tracks.pick')}
      >
        <SelectValue placeholder={t('batch.tracks.pick')} />
      </SelectTrigger>
      <SelectContent>
        {loose.length ? (
          <>
            {tracks.length ? (
              <SelectGroup>
                <SelectLabel>{t('batch.tracks.inVideo')}</SelectLabel>
                {trackItems}
              </SelectGroup>
            ) : null}
            <SelectGroup>
              <SelectLabel>{t('batch.tracks.nextToVideo')}</SelectLabel>
              {loose.map((l) => (
                <SelectItem key={l.path} value={LOOSE + l.path}>
                  {looseText(l)} · <span className="data">{baseName(l.path)}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          </>
        ) : (
          trackItems
        )}
      </SelectContent>
    </Select>
  )
}

export function KindBadge({ work }: { work: Work }): React.JSX.Element {
  const { t } = useTranslation()
  return work.ref ? (
    <Badge tone="muted">
      {t(work.ref.kind === 'series' ? 'batch.works.series' : 'batch.works.movie')}
    </Badge>
  ) : (
    <Badge tone="warning">{t('batch.works.notFound')}</Badge>
  )
}

/** Season and episode of one file (series only). */
export function EpisodeFields({ ctx, index }: { ctx: BatchCtx; index: number }): React.JSX.Element {
  const { t } = useTranslation()
  const r = ctx.rows[index]
  const num = (v: string): number | null => (/^\d{1,4}$/.test(v) ? Number(v) : null)
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      S
      <Input
        aria-label={t('batch.works.season')}
        className="h-7 w-11 px-1.5 text-xs"
        inputMode="numeric"
        value={r.season ?? ''}
        onChange={(e) => editRow(ctx, index, { season: num(e.target.value) })}
      />
      E
      <Input
        aria-label={t('batch.works.episode')}
        className="h-7 w-12 px-1.5 text-xs"
        inputMode="numeric"
        value={r.episode ?? ''}
        onChange={(e) => editRow(ctx, index, { episode: num(e.target.value) })}
      />
    </span>
  )
}

/** "N ready · N need you · N left out · N works". */
export function StatusLine({ ctx }: { ctx: BatchCtx }): React.JSX.Element {
  const { t } = useTranslation()
  const included = ctx.rows.filter((r) => r.include).length
  const attention = ctx.rows.filter((r, i) => r.include && ctx.problems[i]).length
  const out = ctx.rows.length - included
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm" role="status">
      <span>{t('batch.status.ready', { count: included - attention })}</span>
      {attention ? (
        <span className="flex items-center gap-1.5 text-warning">
          <AlertTriangle aria-hidden className="size-4" />
          {t('batch.status.attention', { count: attention })}
        </span>
      ) : null}
      {out ? (
        <span className="text-muted-foreground">{t('batch.status.out', { count: out })}</span>
      ) : null}
      {ctx.single ? null : (
        <span className="text-muted-foreground">
          {t('batch.status.works', { count: ctx.grouping.works.length })}
        </span>
      )}
    </p>
  )
}

const EPISODE: ReadonlySet<RowProblem> = new Set(['no-episode'])

/**
 * Included files that need a look, with the fix inline. `only` narrows to the step's concern:
 * tracks (Tracks step) or episodes (Works step); without it, everything (review).
 */
export function Issues({
  ctx,
  only
}: {
  ctx: BatchCtx
  only?: 'tracks' | 'works'
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const list = ctx.rows.flatMap((r, i) => {
    const p = ctx.problems[i]
    if (!p || !r.include) return []
    if (only === 'works' && !EPISODE.has(p)) return []
    if (only === 'tracks' && EPISODE.has(p)) return []
    return [i]
  })
  if (!list.length) return null
  return (
    <section
      aria-labelledby="batch-issues"
      className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-warning/40 pt-3"
    >
      <h3 id="batch-issues" className="flex items-center gap-2 text-sm font-semibold text-warning">
        <AlertTriangle className="size-4" />
        {t('batch.issues.title', { count: list.length })}
      </h3>
      <ul className="grid grid-cols-[minmax(0,1fr)] divide-y">
        {list.map((i) => {
          const r = ctx.rows[i]
          const series = workOf(ctx.grouping, r)?.ref?.kind === 'series'
          return (
            <li
              key={r.item.path}
              className="grid grid-cols-[minmax(0,1fr)] gap-2 py-3 first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 text-sm break-all">{r.item.relPath}</span>
                <Badge tone="warning">{t(`batch.problem.${ctx.problems[i]!}`)}</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {only !== 'works' && hasSources(r.item) ? (
                  <TrackSelect row={r} onChange={(e) => editRow(ctx, i, e)} />
                ) : null}
                {only !== 'tracks' && series ? <EpisodeFields ctx={ctx} index={i} /> : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto"
                  onClick={() => editRow(ctx, i, { include: false })}
                >
                  {t('batch.issues.leaveOut')}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Skipped for lack of a readable subtitle (and not an MP4, which has its own notice). */
const needsAloneHint = (r: BatchRow): boolean =>
  (r.item.skipped === 'no-supported-track' || r.item.skipped === 'no-subtitle-track') &&
  skipProblem(r.item) !== 'mp4-no-text'

/** Files that will not be translated: skipped by the plan (with why) or left out by the user. */
export function LeftOut({ ctx }: { ctx: BatchCtx }): React.JSX.Element | null {
  const { t } = useTranslation()
  const list = ctx.rows.flatMap((r, i) => (r.include ? [] : [i]))
  if (!list.length) return null
  return (
    <>
      {hasMp4WithoutText(list.map((i) => ctx.rows[i].item)) ? (
        <p className="text-sm text-warning">{t('mp4.noTextBatch')}</p>
      ) : null}
      {list.some((i) => needsAloneHint(ctx.rows[i])) ? (
        <p className="text-sm text-warning">{t('batch.issues.noSourceHint')}</p>
      ) : null}
      <details className="border-t pt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          {t('batch.issues.out', { count: list.length })}
        </summary>
        <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-1.5">
          {list.map((i) => {
            const r = ctx.rows[i]
            return (
              <li key={r.item.path} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 break-all">{r.item.relPath}</span>
                <span className="text-muted-foreground" title={r.item.error}>
                  {r.item.skipped
                    ? t(`batch.problem.${skipProblem(r.item)}`)
                    : r.previousOutput
                      ? t('batch.issues.previousOutput')
                      : t('batch.issues.byYou')}
                </span>
                {!r.item.skipped ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => editRow(ctx, i, { include: true })}
                  >
                    {t('batch.issues.include')}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      </details>
    </>
  )
}

/** A card with a one-line summary that opens to its details. */
export function Collapsible({
  title,
  badge,
  summary,
  defaultOpen,
  children
}: {
  title: React.ReactNode
  badge?: React.ReactNode
  summary: string
  defaultOpen?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(!!defaultOpen)
  return (
    // The step's footer divider closes the last card: no bottom border of its own.
    <article className="border-b last-of-type:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 py-3 text-left"
      >
        <span className="grid grid-cols-[minmax(0,1fr)] min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {title}
            {badge}
          </span>
          <span className="truncate text-xs text-muted-foreground" title={summary}>
            {summary}
          </span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      <Collapse open={open} className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t py-3">
        {children}
      </Collapse>
    </article>
  )
}

/** "1 title recognized: X · Change": the whole batch is one title; Change searches TMDB. */
export function SingleWorkLine({ ctx, work: w }: { ctx: BatchCtx; work: Work }): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const g = ctx.grouping
  const details = useMediaLookup(w.ref, null).data?.details
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <p className="flex flex-wrap items-center gap-x-2 text-sm">
        <span className="text-muted-foreground">{t('batch.files.oneWork')}</span>
        <span className="min-w-0 font-medium break-words">{w.name}</span>
        <Button variant="link" size="inline" onClick={() => setOpen(!open)}>
          {t('batch.files.change')}
        </Button>
      </p>
      {open ? (
        <TitleSearch
          value={details?.title ?? w.name}
          selectedId={w.ref?.id ?? null}
          onPick={(res) => {
            ctx.setGrouping(retitle(g, w, res, details?.title ?? w.name))
            setOpen(false)
          }}
        />
      ) : null}
    </div>
  )
}
