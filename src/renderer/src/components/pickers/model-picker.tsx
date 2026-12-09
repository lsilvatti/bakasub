import { memo, useCallback, useId, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Star, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ModelSummary } from '@shared/ipc-contract'
import { REFERENCE_EPISODE } from '@shared/reference-episode'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@renderer/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from '@renderer/components/ui/popover'
import { RangeSlider } from '@renderer/components/ui/range-slider'
import { isFreeModel, useModels } from '@renderer/data/models'
import { errorMessage } from '@renderer/i18n/error-message'
import {
  makeDefault,
  pricePerMillion,
  toggleItem,
  type ListWithDefault
} from '@renderer/lib/favorites'
import { formatDecimal, formatEpisodeCost } from '@renderer/lib/format'
import {
  defaultModelListOptions,
  families,
  filterAndSortModels,
  matchesModelQuery,
  queryTerms,
  recommendedModels,
  PRICE_STOPS,
  type ModelListOptions,
  type ModelSort
} from '@renderer/lib/model-list'
import { useDebounced } from '@renderer/lib/use-debounced'
import { cn } from '@renderer/lib/utils'

const SORTS: readonly ModelSort[] = ['catalog', 'price-asc', 'price-desc', 'context-desc']
const FLAGS = ['freeOnly', 'jsonOnly', 'hideModerated', 'favoritesOnly'] as const
const ALL = '*'
/** Rows mounted at first; scrolling near the end mounts the next page (300+ rows freeze cmdk). */
const PAGE = 60
/** Distance from the bottom (px) at which the next page is mounted. */
const GROW_MARGIN = 240

/**
 * Subtitle models: the curated "recommended" list by default, the whole OpenRouter catalog (with
 * collapsed filters) on request. Search, favorites (star) and the default model. Controlled: the parent
 * persists `{ list, default }` (favorites + `translation.defaultModel`).
 */
export function ModelPicker({
  value,
  onChange,
  disabled
}: {
  value: ListWithDefault
  onChange: (next: ListWithDefault) => void
  disabled?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const models = useModels()
  const [opts, setOpts] = useState<ModelListOptions>(defaultModelListOptions)
  const [showAll, setShowAll] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [search, setSearch] = useState('')
  // The input stays instant; the list is filtered once typing pauses.
  const query = useDebounced(search, 150)
  const set = (patch: Partial<ModelListOptions>): void => setOpts((o) => ({ ...o, ...patch }))
  const all = useMemo(() => models.data?.models ?? [], [models.data])
  const familyList = useMemo(() => families(all), [all])
  // Favorites first (in the chosen order), so starred models stay at hand.
  const recommended = useMemo(
    () => recommendedModels(all, models.data?.recommended ?? [], value.list),
    [all, models.data, value.list]
  )
  const recommendedMatches = useMemo(() => {
    const terms = queryTerms(query)
    return recommended.filter((m) => matchesModelQuery(m, terms))
  }, [recommended, query])
  const rows = useMemo(
    () => filterAndSortModels(all, { ...opts, query }, value.list),
    [all, opts, query, value.list]
  )
  // Nothing recommended in the catalog (offline cache, renamed ids): show the catalog instead.
  const catalogView = showAll || recommended.length === 0
  const shownRows = catalogView ? rows : recommendedMatches
  // A new search, filter or view starts again from the first page; starring a row does not.
  const windowKey = `${catalogView}|${query}|${JSON.stringify(opts)}`
  const [win, setWin] = useState({ key: windowKey, limit: PAGE })
  const limit = win.key === windowKey ? win.limit : PAGE
  const mountedRows = shownRows.length > limit ? shownRows.slice(0, limit) : shownRows
  const growOnScroll = (e: React.UIEvent<HTMLDivElement>): void => {
    const el = e.currentTarget
    if (limit >= shownRows.length) return
    if (el.scrollTop + el.clientHeight < el.scrollHeight - GROW_MARGIN) return
    setWin({ key: windowKey, limit: limit + PAGE })
  }
  const onToggle = useCallback((id: string) => onChange(toggleItem(value, id)), [onChange, value])
  const onDefault = useCallback((id: string) => onChange(makeDefault(value, id)), [onChange, value])

  if (models.isPending)
    return <p className="text-sm text-muted-foreground">{t('models.loading')}</p>
  if (models.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {t('models.loadFailed')} {errorMessage(models.error)}
      </p>
    )

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <h3 className="text-sm font-medium">
          {catalogView ? t('models.allTitle') : t('models.recommendedTitle')}
        </h3>
        <div className="flex items-center gap-1">
          {catalogView ? (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
            >
              {filtersOpen ? <ChevronDown /> : <ChevronRight />}
              {t('models.filters')}
            </Button>
          ) : null}
          {recommended.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setShowAll((v) => !v)}>
              {catalogView ? t('models.showRecommended') : t('models.showAll')}
            </Button>
          ) : null}
        </div>
      </div>
      {catalogView && filtersOpen ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Select value={opts.sort} onValueChange={(v) => set({ sort: v as ModelSort })}>
              <SelectTrigger
                className="h-8 w-full text-xs sm:w-48"
                aria-label={t('models.sort.label')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORTS.map((x) => (
                  <SelectItem key={x} value={x}>
                    {t(`models.sort.${x}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={opts.family ?? ALL}
              onValueChange={(v) => set({ family: v === ALL ? null : v })}
            >
              <SelectTrigger className="h-8 w-full text-xs sm:w-48" aria-label={t('models.family')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('models.allFamilies')}</SelectItem>
                {familyList.map((f) => (
                  <SelectItem key={f} value={f}>
                    {f}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {FLAGS.map((flag) => (
              <label
                key={flag}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2.5',
                  opts[flag] ? 'border-primary/60 bg-primary-soft/40' : 'bg-background/40'
                )}
              >
                <Checkbox
                  checked={opts[flag]}
                  onCheckedChange={(v) => set({ [flag]: v === true })}
                />
                {t(`models.filter.${flag}`)}
              </label>
            ))}
          </div>
          <PriceRange stops={PRICE_STOPS} opts={opts} onChange={set} />
        </>
      ) : null}
      {models.data.offline ? (
        <p className="flex items-center gap-2 text-xs text-warning">
          <WifiOff className="size-3.5" />
          {t('models.offline')}
        </p>
      ) : null}
      {/* Filtering happens in `filterAndSortModels`: cmdk's own fuzzy scoring re-sorts every row per keystroke. */}
      <Command className="rounded-md border bg-background/40" loop shouldFilter={false}>
        <CommandInput placeholder={t('models.search')} value={search} onValueChange={setSearch} />
        <CommandList className="max-h-[min(24rem,50dvh)]" onScroll={growOnScroll}>
          <CommandEmpty>{t('models.empty')}</CommandEmpty>
          {mountedRows.map((m) => (
            <ModelRow
              key={m.id}
              model={m}
              favorite={value.list.includes(m.id)}
              isDefault={value.default === m.id}
              disabled={disabled}
              onToggle={onToggle}
              onDefault={onDefault}
            />
          ))}
        </CommandList>
      </Command>
      <p className="justify-self-end text-xs text-muted-foreground tabular-nums">
        {catalogView ? (
          <>{t('models.shown', { shown: rows.length, total: all.length })} · </>
        ) : null}
        {t('models.favoritesCount', { count: value.list.length })}
      </p>
    </div>
  )
}

/** Memoized: typing in the search re-renders the picker, not the rows that stay listed. */
const ModelRow = memo(function ModelRow({
  model: m,
  favorite,
  isDefault,
  disabled,
  onToggle,
  onDefault
}: {
  model: ModelSummary
  favorite: boolean
  isDefault: boolean
  disabled?: boolean
  onToggle: (id: string) => void
  onDefault: (id: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const free = isFreeModel(m)
  return (
    // Nothing is truncated: names, ids and prices wrap (a cut price or provider is misleading).
    <CommandItem
      value={m.id}
      onSelect={() => onToggle(m.id)}
      disabled={disabled}
      className="flex-wrap items-start py-2 sm:flex-nowrap"
    >
      <Star
        className={cn(
          'mt-0.5 size-4 shrink-0',
          favorite ? 'fill-primary text-primary' : 'text-muted-foreground'
        )}
        aria-label={favorite ? t('models.unfavorite') : t('models.favorite')}
      />
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-medium break-words">{m.name}</span>
          {free ? <Badge tone="success">{t('models.free')}</Badge> : null}
          {m.isModerated ? (
            <ModeratedBadge hint={t('models.moderatedHint')} label={t('models.moderated')} />
          ) : null}
        </span>
        <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span className="break-all">{m.id}</span>
          <EpisodeCost model={m} free={free} />
        </span>
      </span>
      {isDefault || favorite ? (
        <span className="flex w-full shrink-0 items-center justify-end gap-1 pt-1 sm:w-auto sm:pt-0">
          {isDefault ? (
            <Badge tone="primary">{t('models.default')}</Badge>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={(e) => {
                // Inside a cmdk item: don't also toggle the star.
                e.stopPropagation()
                onDefault(m.id)
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {t('models.makeDefault')}
            </Button>
          )}
        </span>
      ) : null}
    </CommandItem>
  )
})

/**
 * Price filter: one range for both the input and the output price (USD per 1M tokens). The
 * ends mean "no bound"; with the right end at the top, models with a dynamic price stay listed.
 */
function PriceRange({
  stops,
  opts,
  onChange
}: {
  stops: readonly number[]
  opts: ModelListOptions
  onChange: (patch: Partial<ModelListOptions>) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const last = stops.length - 1
  const index = (v: number | null, fallback: number): number =>
    v === null
      ? fallback
      : Math.max(
          0,
          stops.findIndex((s) => s >= v)
        )
  const lo = index(opts.priceMin, 0)
  const hi = index(opts.priceMax, last)
  const fmt = (v: number): string => `$${formatDecimal(v, i18n.language)}`
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{t('models.price.label')}</span>
        <span className="data shrink-0 whitespace-nowrap">
          {fmt(stops[lo])} – {hi === last ? `${fmt(stops[last])}+` : fmt(stops[hi])}
        </span>
      </div>
      <RangeSlider
        max={last}
        value={[lo, hi]}
        labels={[t('models.price.min'), t('models.price.max')]}
        onChange={([a, b]) =>
          onChange({ priceMin: a === 0 ? null : stops[a], priceMax: b === last ? null : stops[b] })
        }
      />
    </div>
  )
}

function ModeratedBadge({ label, hint }: { label: string; hint: string }): React.JSX.Element {
  const descId = useId()
  return (
    <Popover>
      <Tooltip content={hint}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-describedby={descId}
            className="inline-flex rounded-md"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Badge tone="warning">{label}</Badge>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <span id={descId} className="sr-only">
        {hint}
      </span>
      <PopoverContent
        side="top"
        align="start"
        className="w-auto max-w-[min(16rem,calc(100vw-2rem))] px-2.5 py-1.5 text-xs leading-relaxed"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {hint}
      </PopoverContent>
    </Popover>
  )
}

/**
 * "≈ US$ 0,02 per 40-min episode" instead of a price per 1M tokens, which says little about what a
 * subtitle file costs. The per-token price stays in the tooltip and opens on tap/click via Popover.
 */
export function EpisodeCost({
  model: m,
  free
}: {
  model: ModelSummary
  free: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const descId = useId()
  if (free) return <span>{t('models.free')}</span>
  if (!m.pricing || m.episodeCost === null) return <span>{t('models.dynamicPrice')}</span>
  const { value, under } = formatEpisodeCost(m.episodeCost, i18n.language)
  const detail = t('models.perMillion', {
    input: pricePerMillion(m.pricing.prompt, i18n.language),
    output: pricePerMillion(m.pricing.completion, i18n.language)
  })
  return (
    <Popover>
      <Tooltip content={detail}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-describedby={descId}
            className="data relative inline-flex items-center rounded-xs text-left underline decoration-dotted decoration-muted-foreground/60 underline-offset-2 hover:text-foreground before:absolute before:-inset-x-1 before:-inset-y-2 before:content-[''] sm:before:hidden [@media(pointer:coarse)]:before:block"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {t(under ? 'models.perEpisodeUnder' : 'models.perEpisode', {
              cost: value,
              minutes: REFERENCE_EPISODE.minutes
            })}
          </button>
        </PopoverTrigger>
      </Tooltip>
      <span id={descId} className="sr-only">
        {detail}
      </span>
      <PopoverContent
        side="top"
        align="start"
        className="data w-auto max-w-[calc(100vw-2rem)] px-2.5 py-1.5 text-xs"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {detail}
      </PopoverContent>
    </Popover>
  )
}
