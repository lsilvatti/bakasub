/** US$ amounts: small values keep enough digits to not read as zero. */
export function formatUsd(v: number, lang: string): string {
  const digits = v === 0 || v >= 1 ? 2 : v < 0.01 ? 4 : 3
  return formatDecimal(v, lang, { digits })
}

/** Cost per episode as money in the app language ("US$ 0,02"); under a cent it says so. */
export function formatEpisodeCost(v: number, lang: string): { value: string; under: boolean } {
  const money = (n: number): string =>
    new Intl.NumberFormat(lang, { style: 'currency', currency: 'USD' }).format(n)
  return v < 0.01 ? { value: money(0.01), under: true } : { value: money(v), under: false }
}

/**
 * Number in the app language (not the system's). Without `digits`, keeps the ones the value has.
 * `grouping: false` for editable fields, where a thousands separator would read as a decimal one.
 */
export function formatDecimal(
  v: number,
  lang: string,
  { digits, grouping = true }: { digits?: number; grouping?: boolean } = {}
): string {
  return new Intl.NumberFormat(lang, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits ?? 20,
    useGrouping: grouping
  }).format(v)
}

const TYPED_DECIMAL = /^-?(\d+([.,]\d*)?|[.,]\d+)$/

/**
 * A number typed in a field: comma or dot as the decimal separator, no thousands separator.
 * `NaN` for anything else (empty included).
 */
export function parseDecimal(text: string): number {
  const s = text.trim()
  return TYPED_DECIMAL.test(s) ? Number(s.replace(',', '.')) : NaN
}

export const formatInt = (n: number, lang: string): string =>
  new Intl.NumberFormat(lang).format(Math.round(n))

export const formatDate = (iso: string, lang: string): string =>
  new Intl.DateTimeFormat(lang, { dateStyle: 'medium' }).format(new Date(iso))

/** `hh:mm:ss` position in the video (subtitle timestamps). */
export function formatTimecode(ms: number): string {
  const s = Math.floor(ms / 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

/** Binary size for downloads ("84.3 MB"). */
export function formatBytes(bytes: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB']
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  const n = new Intl.NumberFormat(lang, { maximumFractionDigits: i === 0 ? 0 : 1 }).format(v)
  return `${n} ${units[i]}`
}

/** Last segment of a file path, for either separator. */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
