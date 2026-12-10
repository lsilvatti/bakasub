import type { Timecode } from '../core/types'

const TIME = String.raw`(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:([.,])(\d{1,3}))?`
const TIMING = new RegExp(String.raw`^(\s*)(${TIME})(\s*)-->(\s*)(${TIME})((?:[ \t].*)?)$`)
const CANONICAL_TIME = /^(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}$/

export interface ParsedVttTiming {
  readonly start: Timecode
  readonly end: Timecode
  /** Raw cue settings (`align:`, `position:`, etc.) including the leading space. */
  readonly settings: string
  /** Non-canonical timestamp fields, comma separator, or invalid `-->` spacing. */
  readonly quirks: { readonly format: boolean }
  /** Whether the original timestamp included hours (preserved on repair). */
  readonly hours: { readonly start: boolean; readonly end: boolean }
}

function toMs(h: string | undefined, m: string, s: string, frac: string | undefined): number {
  // Same rule as SRT/ffmpeg: fractional part is parsed as integer milliseconds.
  return ((Number(h ?? 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + (frac ? Number(frac) : 0)
}

/** Returns `null` if the line is not a recognizable timing line. */
export function parseVttTiming(line: string): ParsedVttTiming | null {
  const m = TIMING.exec(line)
  if (!m) return null
  const [
    ,
    lead,
    startRaw,
    h1,
    m1,
    s1,
    ,
    f1,
    wsBefore,
    wsAfter,
    endRaw,
    h2,
    m2,
    s2,
    ,
    f2,
    settings
  ] = m
  const format =
    lead !== '' ||
    wsBefore !== ' ' ||
    wsAfter !== ' ' ||
    !CANONICAL_TIME.test(startRaw) ||
    !CANONICAL_TIME.test(endRaw)
  return {
    start: { ms: toMs(h1, m1, s1, f1), raw: startRaw },
    end: { ms: toMs(h2, m2, s2, f2), raw: endRaw },
    settings,
    quirks: { format },
    hours: { start: h1 !== undefined, end: h2 !== undefined }
  }
}

/** Formats as `mm:ss.ttt`, or `hh:mm:ss.ttt` when >= 1h or `withHours` is set. */
export function formatVttTimestamp(ms: number, withHours: boolean): string {
  const pad = (n: number, w: number): string => String(n).padStart(w, '0')
  const h = Math.floor(ms / 3_600_000)
  const base = `${pad(Math.floor(ms / 60_000) % 60, 2)}:${pad(Math.floor(ms / 1000) % 60, 2)}.${pad(ms % 1000, 3)}`
  return withHours || h > 0 ? `${pad(h, 2)}:${base}` : base
}
