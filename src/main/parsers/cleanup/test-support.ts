import { nodesRaw } from '../core/nodes'
import type { Cue, SubtitleDocument } from '../core/types'
import { srtFormat } from '../srt'
import { vttFormat } from '../vtt'
import { escapeVttText } from '../vtt/inline-lexer'
import { cleanDocument } from './clean-document'
import type { CleanupOptions } from './types'

export const NO_CLEANUP: CleanupOptions = {
  hearingImpaired: false,
  keepLyrics: false,
  removeTags: false,
  removeEmoji: false
}
export const TAGS: CleanupOptions = { ...NO_CLEANUP, removeTags: true }
export const EMOJI: CleanupOptions = { ...NO_CLEANUP, removeEmoji: true }
export const HI: CleanupOptions = { ...NO_CLEANUP, hearingImpaired: true }
export const HI_KEEP_LYRICS: CleanupOptions = { ...HI, keepLyrics: true }

export const cuesOf = <F>(doc: SubtitleDocument<F>): Cue<F>[] =>
  doc.items.filter((i): i is Cue<F> => i.kind === 'cue')

export type TextFormat = 'srt' | 'vtt'

/** Documento de um cue só com o texto dado. */
export function oneCue(format: TextFormat, body: string): SubtitleDocument<unknown> {
  return format === 'srt'
    ? srtFormat.parse(`1\n00:00:01,000 --> 00:00:02,000\n${body}\n`)
    : vttFormat.parse(`WEBVTT\n\n00:01.000 --> 00:02.000\n${body}\n`)
}

/** Texto do cue depois da limpeza, como sai no arquivo; `null` quando a fala foi removida. */
export function cleaned(format: TextFormat, body: string, options: CleanupOptions): string | null {
  const [cue] = cuesOf(cleanDocument(oneCue(format, body), options).doc)
  if (!cue) return null
  return nodesRaw(cue.nodes, format === 'vtt' ? escapeVttText : undefined)
}
