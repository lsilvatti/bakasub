import { canonicalTag } from './languages'

/**
 * Language names (English display names, native spellings and the aliases media servers and
 * release names use) -> BCP-47. Shared by the Sonarr/Radarr language parser and the loose
 * subtitle filename parser so both read "Portuguese (Brazil)", "Brazilian" or "ptbr" the same way.
 */

const KNOWN_DISPLAY_CODES = [
  'af',
  'ar',
  'bg',
  'bs',
  'ca',
  'cs',
  'cy',
  'da',
  'de',
  'el',
  'en',
  'en-GB',
  'en-US',
  'es',
  'es-419',
  'et',
  'eu',
  'fa',
  'fi',
  'fil',
  'fr',
  'fr-CA',
  'gl',
  'he',
  'hi',
  'hr',
  'hu',
  'id',
  'is',
  'it',
  'ja',
  'ko',
  'lt',
  'lv',
  'mk',
  'ms',
  'nb',
  'nl',
  'no',
  'pl',
  'pt',
  'pt-BR',
  'pt-PT',
  'ro',
  'ru',
  'sk',
  'sl',
  'sq',
  'sr',
  'sv',
  'th',
  'tl',
  'tr',
  'uk',
  'vi',
  'zh',
  'zh-CN',
  'zh-Hans',
  'zh-Hant',
  'zh-TW'
] as const

/** Lowercase, no diacritics, punctuation collapsed to single spaces: "Português (Brasil)" -> "portugues brasil". */
function nameKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const NAME_TO_TAG: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>()
  try {
    const display = new Intl.DisplayNames(['en'], { type: 'language' })
    for (const code of KNOWN_DISPLAY_CODES) {
      const name = display.of(code)
      if (name) map.set(nameKey(name), code)
    }
  } catch {
    // The alias table below still covers the common names if Intl.DisplayNames is unavailable.
  }
  const aliases: Array<[string, string]> = [
    ['brazilian portuguese', 'pt-BR'],
    ['portuguese (brazil)', 'pt-BR'],
    ['portuguese (brazilian)', 'pt-BR'],
    ['portuguese br', 'pt-BR'],
    ['brazilian', 'pt-BR'],
    ['ptbr', 'pt-BR'],
    ['portugues brasil', 'pt-BR'],
    ['portugues brasileiro', 'pt-BR'],
    ['portugues do brasil', 'pt-BR'],
    ['portuguese (portugal)', 'pt-PT'],
    ['portuguese pt', 'pt-PT'],
    ['european portuguese', 'pt-PT'],
    ['ptpt', 'pt-PT'],
    ['portugues portugal', 'pt-PT'],
    ['portugues europeu', 'pt-PT'],
    ['portugues', 'pt'],
    ['chinese (simplified)', 'zh-Hans'],
    ['chinese (traditional)', 'zh-Hant'],
    ['latin american spanish', 'es-419'],
    ['english', 'en'],
    ['japanese', 'ja'],
    ['portuguese', 'pt'],
    ['spanish', 'es'],
    ['french', 'fr'],
    ['german', 'de'],
    ['italian', 'it'],
    ['korean', 'ko'],
    ['chinese', 'zh'],
    ['russian', 'ru'],
    ['arabic', 'ar']
  ]
  for (const [name, code] of aliases) {
    const key = nameKey(name)
    // Aliases win over Intl names: "Brazilian Portuguese" is Intl's own name for pt-BR, the rest
    // are spellings it does not know.
    if (!map.has(key)) map.set(key, code)
  }
  return map
})()

/** BCP-47 tag for a language name or alias, or `null` when the text is not a known name. */
export function languageNameToTag(raw: string): string | null {
  const key = nameKey(raw)
  if (!key) return null
  const tag = NAME_TO_TAG.get(key)
  return tag ? (canonicalTag(tag) ?? null) : null
}
