/**
 * ISO 639-2 (bibliographic and terminological) -> BCP-47 for common release languages.
 * Outside the table (or `und`/`mul`/`zxx`) => `undefined`: the language stays unknown.
 */
const ISO_639_2: Readonly<Record<string, string>> = {
  afr: 'af',
  alb: 'sq',
  sqi: 'sq',
  ara: 'ar',
  baq: 'eu',
  eus: 'eu',
  bos: 'bs',
  cym: 'cy',
  wel: 'cy',
  glg: 'gl',
  ice: 'is',
  isl: 'is',
  mac: 'mk',
  mkd: 'mk',
  bul: 'bg',
  cat: 'ca',
  chi: 'zh',
  zho: 'zh',
  cze: 'cs',
  ces: 'cs',
  dan: 'da',
  dut: 'nl',
  nld: 'nl',
  eng: 'en',
  est: 'et',
  fin: 'fi',
  fre: 'fr',
  fra: 'fr',
  ger: 'de',
  deu: 'de',
  gre: 'el',
  ell: 'el',
  heb: 'he',
  hin: 'hi',
  hrv: 'hr',
  hun: 'hu',
  ind: 'id',
  ita: 'it',
  jpn: 'ja',
  kor: 'ko',
  lav: 'lv',
  lit: 'lt',
  may: 'ms',
  msa: 'ms',
  nor: 'no',
  nob: 'nb',
  per: 'fa',
  fas: 'fa',
  pob: 'pt-BR',
  pol: 'pl',
  por: 'pt',
  rum: 'ro',
  ron: 'ro',
  rus: 'ru',
  slo: 'sk',
  slk: 'sk',
  slv: 'sl',
  spa: 'es',
  srp: 'sr',
  swe: 'sv',
  tha: 'th',
  tur: 'tr',
  ukr: 'uk',
  vie: 'vi',
  fil: 'fil',
  tgl: 'tl'
}

export function toBcp47(iso6392: string | undefined): string | undefined {
  return iso6392 ? ISO_639_2[iso6392.toLowerCase()] : undefined
}

/** Canonical BCP-47, or `undefined` for `und` and invalid tags. */
export function canonicalTag(tag: string | undefined): string | undefined {
  if (!tag || /^(und|mul|zxx|mis)$/i.test(tag)) return undefined
  try {
    return Intl.getCanonicalLocales(tag)[0]
  } catch {
    return undefined
  }
}
