import { normalizeSubtitleLangToken } from '../media/loose-subtitles'

/**
 * Bazarr language rules as BakaSub understands them.
 *
 * Where they come from (Bazarr >= 1.2.2, the first release with `general.language_equals`):
 * - Equivalences: `GET /api/system/settings` -> `general.language_equals`, a list of
 *   `"<source>:<target>"` strings (Settings -> Languages -> Mappings). One-way: a subtitle that
 *   Bazarr sees as `<source>` is accepted as `<target>` (e.g. `por:pob`). Each side is a code2/code3
 *   (`pt`, `por`, `spa-MX`) with an optional `@hi` / `@forced` decoration.
 * - Profiles: `GET /api/system/languages/profiles` -> `[{ profileId, name, items: [{ language,
 *   forced, hi, ... }] }]`, where `language` is a code2 (`en`, `pb`, `zt`...).
 * - Per item: `profileId` (nullable) on every entry of `GET /api/series` / `GET /api/movies`.
 */

/** A subtitle in `from` satisfies a wanted `to` (one-way, as in Bazarr). Both BCP-47. */
export interface BazarrLanguageEquivalence {
  from: string
  to: string
}

/** A Bazarr language profile reduced to the languages BakaSub can count (BCP-47, no forced-only). */
export interface BazarrLanguageProfile {
  id: number
  name: string
  languages: string[]
}

/** What Bazarr wants for one series/movie. `wanted: false` = no profile, or nothing countable. */
export interface BazarrItemRule {
  wanted: boolean
  languages: string[]
}

/**
 * Bazarr-specific codes that are not ISO 639: its "custom languages"
 * (`bazarr/languages/custom_lang.py`). Everything else goes through `normalizeSubtitleLangToken`.
 */
const BAZARR_CUSTOM_LANGUAGES: Readonly<Record<string, string>> = {
  pob: 'pt-BR',
  pb: 'pt-BR',
  zht: 'zh-TW',
  zt: 'zh-TW',
  spl: 'es-419',
  ea: 'es-419'
}

/** Normalizes one Bazarr language code (code2, code3 or `code-REGION`) to BCP-47, or `null`. */
export function bazarrLanguageToBcp47(raw: string): string | null {
  const code = raw.trim()
  if (!code) return null
  const custom = BAZARR_CUSTOM_LANGUAGES[code.toLowerCase()]
  if (custom) return custom
  return normalizeSubtitleLangToken(code)
}

type Variant = 'standard' | 'hi' | 'forced'

function parseEndpoint(text: string): { code: string; variant: Variant } | null {
  const parts = text.split('@')
  if (parts.length > 2) return null
  const [code, decoration] = parts
  if (!code || code.trim() !== code) return null
  if (decoration === undefined) return { code, variant: 'standard' }
  if (decoration === 'hi' || decoration === 'forced') return { code, variant: decoration }
  return null
}

/**
 * Parses `general.language_equals` into one-way BCP-47 pairs. Entries BakaSub cannot honour are
 * dropped: malformed ones, unknown languages, forced variants (forced tracks never count towards
 * coverage), and pairs that collapse to the same tag (e.g. `eng@hi:eng`). Duplicates are removed.
 */
export function parseLanguageEquivalences(raw: readonly unknown[]): BazarrLanguageEquivalence[] {
  const seen = new Set<string>()
  const out: BazarrLanguageEquivalence[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const sides = entry.split(':')
    if (sides.length !== 2) continue
    const source = parseEndpoint(sides[0])
    const target = parseEndpoint(sides[1])
    if (!source || !target) continue
    if (source.variant === 'forced' || target.variant === 'forced') continue
    const from = bazarrLanguageToBcp47(source.code)
    const to = bazarrLanguageToBcp47(target.code)
    if (!from || !to || from === to) continue
    const key = `${from}>${to}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ from, to })
  }
  return out
}

function isForced(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  return typeof value === 'string' && value.trim().toLowerCase() === 'true'
}

/** Wanted languages of one profile: BCP-47, deduplicated, forced-only entries excluded. */
export function profileLanguages(
  items: ReadonlyArray<{ language: string; forced?: unknown }>
): string[] {
  const languages: string[] = []
  for (const item of items) {
    if (isForced(item.forced)) continue
    const tag = bazarrLanguageToBcp47(item.language)
    if (tag && !languages.includes(tag)) languages.push(tag)
  }
  return languages
}
