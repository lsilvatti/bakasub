import { analyse } from 'chardet'
import type { DocumentMeta } from '../core/types'
import { analyzeEol } from './eol'

export interface DecodedSubtitle {
  text: string
  meta: DocumentMeta
}

/** Latin-1 and Western variants are treated as windows-1252 (a superset in practice). */
const WESTERN = new Set(['iso-8859-1', 'iso-8859-15', 'windows-1252', 'ascii'])

/** Detector encodings we accept; anything else falls back to windows-1252. */
const ALLOWED = new Set([
  'utf-16le',
  'utf-16be',
  'windows-1250',
  'windows-1251',
  'windows-1253',
  'windows-1254',
  'windows-1255',
  'windows-1256',
  'windows-1257',
  'windows-1258',
  'iso-8859-2',
  'iso-8859-5',
  'iso-8859-7',
  'iso-8859-9',
  'koi8-r',
  'shift_jis',
  'euc-jp',
  'euc-kr',
  'big5',
  'gb18030'
])

const FALLBACK = 'windows-1252'

/** Byte cap passed to chardet (`analyse` is synchronous; subtitle files can reach 50 MB). */
export const DETECT_SAMPLE_BYTES = 128 * 1024

/** Confidence assigned to a UTF-8 BOM followed by invalid UTF-8 bytes (classified as 'low'). */
const BAD_BOM_CONFIDENCE = 0.3

const NEWLINE = 0x0a
const BINARY_SECTIONS = ['[Fonts]', '[Graphics]']

/** Strips `[Fonts]`/`[Graphics]` blocks (pure ASCII uuencode) so they do not skew encoding detection. */
function stripBinarySections(input: Uint8Array): Uint8Array {
  let buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  for (const tag of BINARY_SECTIONS) {
    for (;;) {
      const start = buf.indexOf(tag)
      if (start < 0) break
      const next = buf.indexOf('\n[', start + tag.length)
      const end = next < 0 ? buf.length : next + 1
      buf = Buffer.concat([buf.subarray(0, start), buf.subarray(end)])
    }
  }
  return buf
}

/** Start, middle, and end slices (line-aligned) totaling at most `limit` bytes. */
function sampleForDetection(input: Uint8Array, limit = DETECT_SAMPLE_BYTES): Uint8Array {
  if (input.length <= limit) return input
  const body = stripBinarySections(input)
  if (body.length <= limit) return body
  const part = Math.floor(limit / 3)
  const alignedStart = (from: number): number => {
    if (from === 0) return 0
    const nl = body.indexOf(NEWLINE, from)
    return nl < 0 ? from : nl + 1
  }
  const offsets = [0, Math.floor((body.length - part) / 2), body.length - part]
  return Buffer.concat(
    offsets.map((o) => {
      const a = alignedStart(o)
      return body.subarray(a, Math.min(a + part, body.length))
    })
  )
}

function decodeWith(label: string, bytes: Uint8Array, fatal: boolean): string {
  // ignoreBOM: true preserves any residual U+FEFF so nothing is silently dropped.
  return new TextDecoder(label, { fatal, ignoreBOM: true }).decode(bytes)
}

function strictUtf8(bytes: Uint8Array): string | null {
  try {
    return decodeWith('utf-8', bytes, true)
  } catch {
    return null
  }
}

function build(
  text: string,
  encoding: string,
  confidence: number | null,
  bom: boolean
): DecodedSubtitle {
  return { text, meta: { encoding, confidence, bom, ...analyzeEol(text) } }
}

/** Metadata for already-decoded text (tests and non-file inputs). */
export function metaFromText(text: string): DocumentMeta {
  return build(text, 'utf-8', null, false).meta
}

/**
 * Decodes raw bytes into text + metadata. Order: BOM (validated UTF-8) -> strict UTF-8 -> bounded
 * sample detection. Never throws: worst case is windows-1252 with low confidence for the UI to surface.
 */
export function decodeSubtitle(input: Uint8Array): DecodedSubtitle {
  if (input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf) {
    const body = input.subarray(3)
    const strict = strictUtf8(body)
    if (strict !== null) return build(strict, 'utf-8', null, true)
    // BOM declares UTF-8 but content is invalid (likely Latin-1/1252 with a spurious BOM):
    // decode with U+FFFD replacement and report low confidence so the UI surfaces it.
    return build(decodeWith('utf-8', body, false), 'utf-8', BAD_BOM_CONFIDENCE, true)
  }
  if (input.length >= 2 && input[0] === 0xff && input[1] === 0xfe) {
    return build(decodeWith('utf-16le', input.subarray(2), false), 'utf-16le', null, true)
  }
  if (input.length >= 2 && input[0] === 0xfe && input[1] === 0xff) {
    return build(decodeWith('utf-16be', input.subarray(2), false), 'utf-16be', null, true)
  }

  const utf8 = strictUtf8(input)
  if (utf8 !== null) return build(utf8, 'utf-8', null, false)

  const best = analyse(sampleForDetection(input))[0]
  const name = best?.name.toLowerCase() ?? ''
  const confidence = best ? best.confidence / 100 : 0
  const label = ALLOWED.has(name) && !WESTERN.has(name) ? name : FALLBACK
  try {
    return build(decodeWith(label, input, false), label, confidence, false)
  } catch {
    return build(decodeWith(FALLBACK, input, false), FALLBACK, confidence, false)
  }
}
