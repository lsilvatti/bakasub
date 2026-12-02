/**
 * Target languages offered in the picker (canonical BCP-47, as the Main stores them). Names come
 * from `Intl.DisplayNames` in the UI language, so the list itself has no text to translate.
 */
export const TARGET_LANGUAGES = [
  'ar',
  'bg',
  'ca',
  'cs',
  'da',
  'de',
  'el',
  'en',
  'es',
  'es-419',
  'et',
  'fa',
  'fi',
  'fil',
  'fr',
  'he',
  'hi',
  'hr',
  'hu',
  'id',
  'it',
  'ja',
  'ko',
  'lt',
  'lv',
  'ms',
  'nb',
  'nl',
  'pl',
  'pt-BR',
  'pt-PT',
  'ro',
  'ru',
  'sk',
  'sl',
  'sr',
  'sv',
  'th',
  'tr',
  'uk',
  'vi',
  'zh-Hans',
  'zh-Hant'
] as const

const cache = new Map<string, Intl.DisplayNames>()

/** "Brazilian Portuguese" / "português (Brasil)"; the tag itself when the runtime has no name. */
export function languageName(tag: string, uiLang: string): string {
  let names = cache.get(uiLang)
  if (!names) {
    names = new Intl.DisplayNames([uiLang, 'en'], { type: 'language', fallback: 'code' })
    cache.set(uiLang, names)
  }
  try {
    const name = names.of(tag) ?? tag
    // Portuguese, Spanish, French… names are lowercase in CLDR ("português"); as a label they
    // start with a capital ("Português (Brasil)").
    return name.charAt(0).toLocaleUpperCase(uiLang) + name.slice(1)
  } catch {
    return tag
  }
}

/** Chinese region subtags the curated list names by script instead. */
const CHINESE_SCRIPT: Record<string, string> = {
  cn: 'zh-Hans',
  sg: 'zh-Hans',
  tw: 'zh-Hant',
  hk: 'zh-Hant',
  mo: 'zh-Hant'
}

/**
 * The target language that matches a system or app language (`navigator.language`, `ui.language`):
 * the exact tag, then the same base language (`pt` → `pt-BR`, `es-MX` → `es`), then `null` when
 * the list has nothing for it. The first-run setup prefills the default with it.
 */
export function targetLanguageFor(requested: string | null | undefined): string | null {
  if (!requested) return null
  const [base, ...rest] = requested.toLowerCase().replaceAll('_', '-').split('-')
  const wanted = [base, ...rest].join('-')
  const exact = TARGET_LANGUAGES.find((l) => l.toLowerCase() === wanted)
  if (exact) return exact
  if (base === 'zh') {
    const script = rest.find((p) => p === 'hans' || p === 'hant')
    if (script) return script === 'hans' ? 'zh-Hans' : 'zh-Hant'
    return CHINESE_SCRIPT[rest[rest.length - 1] ?? ''] ?? 'zh-Hans'
  }
  const alias = base === 'no' ? 'nb' : base === 'tl' ? 'fil' : base
  return (
    TARGET_LANGUAGES.find((l) => l.toLowerCase() === alias) ??
    TARGET_LANGUAGES.find((l) => l.toLowerCase().split('-')[0] === alias) ??
    null
  )
}
