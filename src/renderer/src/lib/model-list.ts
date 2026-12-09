import type { ModelSummary } from '@shared/ipc-contract'

export type ModelSort = 'catalog' | 'price-asc' | 'price-desc' | 'context-desc'

export interface ModelListOptions {
  sort: ModelSort
  /** Provider prefix of the id (`google`, `anthropic`…); `null` = all. */
  family: string | null
  freeOnly: boolean
  jsonOnly: boolean
  /** Hide models whose provider moderates content. */
  hideModerated: boolean
  favoritesOnly: boolean
  /**
   * Price range in USD per 1M tokens, applied to both the input and the output price.
   * `null` = no bound. Any bound hides models with a dynamic price.
   */
  priceMin: number | null
  priceMax: number | null
  /** Text search over name and id; every word must match (case- and accent-insensitive). */
  query?: string
}

export const defaultModelListOptions: ModelListOptions = {
  sort: 'catalog',
  family: null,
  freeOnly: false,
  jsonOnly: false,
  hideModerated: false,
  favoritesOnly: false,
  priceMin: null,
  priceMax: null
}

export const familyOf = (id: string): string => id.split('/')[0] ?? id

/** Lower-case, accent-free form used by the text search. */
const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** Search words of `query`; empty when the query is blank. */
export const queryTerms = (query: string | undefined): string[] =>
  query ? fold(query).split(/\s+/).filter(Boolean) : []

/**
 * Plain substring match, so the result keeps the list order (no fuzzy ranking reshuffling rows as
 * the person types): every term must appear in the model's name or id.
 */
export function matchesModelQuery(m: ModelSummary, terms: readonly string[]): boolean {
  if (terms.length === 0) return true
  const haystack = fold(`${m.name} ${m.id}`)
  return terms.every((t) => haystack.includes(t))
}

const isFree = (m: ModelSummary): boolean =>
  m.id.endsWith(':free') ||
  (m.pricing !== null && m.pricing.prompt === 0 && m.pricing.completion === 0)

/** Typical subtitle job: output about the size of the input, so both prices count equally. */
const price = (m: ModelSummary): number | null =>
  m.pricing ? m.pricing.prompt + m.pricing.completion : null

/** Families present in the catalog, sorted by name. */
export const families = (models: readonly ModelSummary[]): string[] =>
  [...new Set(models.map((m) => familyOf(m.id)))].sort()

/**
 * Filter and sort for the model picker. Favorites always come first (in the chosen order);
 * models with a dynamic price (`null`) go last when sorting by price.
 */
export function filterAndSortModels(
  models: readonly ModelSummary[],
  o: ModelListOptions,
  favorites: readonly string[]
): ModelSummary[] {
  const fav = new Set(favorites)
  const terms = queryTerms(o.query)
  const shown = models.filter(
    (m) =>
      matchesModelQuery(m, terms) &&
      (!o.favoritesOnly || fav.has(m.id)) &&
      (o.family === null || familyOf(m.id) === o.family) &&
      (!o.freeOnly || isFree(m)) &&
      (!o.jsonOnly || m.structuredOutputs) &&
      (!o.hideModerated || !m.isModerated) &&
      inPriceRange(m, o.priceMin, o.priceMax)
  )
  const byPrice =
    (dir: 1 | -1) =>
    (a: ModelSummary, b: ModelSummary): number => {
      const pa = price(a)
      const pb = price(b)
      if (pa === null || pb === null) return pa === pb ? 0 : pa === null ? 1 : -1
      return (pa - pb) * dir
    }
  const sorted =
    o.sort === 'price-asc'
      ? [...shown].sort(byPrice(1))
      : o.sort === 'price-desc'
        ? [...shown].sort(byPrice(-1))
        : o.sort === 'context-desc'
          ? [...shown].sort((a, b) => (b.contextLength ?? 0) - (a.contextLength ?? 0))
          : shown
  return [...sorted.filter((m) => fav.has(m.id)), ...sorted.filter((m) => !fav.has(m.id))]
}

/** USD per 1M tokens. */
const perMillion = (perToken: number): number => perToken * 1_000_000

/** Both the input and the output price inside [min, max] (per 1M tokens). */
export function inPriceRange(m: ModelSummary, min: number | null, max: number | null): boolean {
  if (min === null && max === null) return true
  if (!m.pricing) return false
  return [perMillion(m.pricing.prompt), perMillion(m.pricing.completion)].every(
    (p) => (min === null || p >= min - 1e-9) && (max === null || p <= max + 1e-9)
  )
}

/**
 * Price slider stops (USD per 1M). Fine-grained at the bottom, where most of the catalog sits and
 * small steps matter; the last stop means "and above" (only a handful of models cost more than $10).
 */
export const PRICE_STOPS: readonly number[] = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 1, 3, 5, 10]

/**
 * The recommended view: the favorites (recommended or not) in their chosen order, then the curated
 * ids that the catalog still lists (the Main already drops absent ones; this also guards a stale
 * `ModelList`) in the curated order. Empty when nothing curated is listed, so the picker falls back
 * to the catalog.
 */
export function recommendedModels(
  models: readonly ModelSummary[],
  recommended: readonly string[],
  favorites: readonly string[]
): ModelSummary[] {
  const byId = new Map(models.map((m) => [m.id, m]))
  const curated = recommended.flatMap((id) => byId.get(id) ?? [])
  if (curated.length === 0) return []
  const fav = new Set(favorites)
  const starred = favorites.flatMap((id) => byId.get(id) ?? [])
  return [...starred, ...curated.filter((m) => !fav.has(m.id))]
}
