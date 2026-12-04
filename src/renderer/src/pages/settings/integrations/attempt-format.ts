export type AttemptReasonKey =
  'unreachable' | 'timeout' | 'auth' | 'http' | 'disabled' | 'unconfigured'

const REASON_SUFFIX_MAP: Record<string, AttemptReasonKey> = {
  UNREACHABLE: 'unreachable',
  TIMEOUT: 'timeout',
  AUTH: 'auth',
  HTTP: 'http',
  DISABLED: 'disabled',
  UNCONFIGURED: 'unconfigured'
}

export function shortAttemptReasonKey(code: string | undefined): AttemptReasonKey | null {
  if (!code) return null
  const sep = code.indexOf('_')
  const suffix = sep >= 0 ? code.slice(sep + 1) : code
  return REASON_SUFFIX_MAP[suffix] ?? null
}

export function formatAttemptTime(iso: string, lang: string, todayLabel: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    const time = new Intl.DateTimeFormat(lang, { timeStyle: 'short' }).format(d)
    return todayLabel.replace('{{time}}', time)
  }
  return new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(d)
}
