import { text } from '../../core/nodes'
import type { Node } from '../../core/types'
import { graphemes } from '../../core/segmentation/payload-codec'
import type { CleanupRule } from '../types'

/** Cheap pre-filter: without one of these characters, the text cannot contain emoji. */
const CANDIDATE = /[\p{Emoji_Presentation}️⃣]/u
const KEYCAP = /^[0-9#*]️?⃣/
/**
 * Sequences rendered as emoji. `Extended_Pictographic` alone matches `© ® ™ ♥`, so it only counts
 * when followed by U+FE0F; U+FE0E requests text presentation.
 */
const SHOWN_AS_EMOJI = /\p{Emoji_Presentation}(?!︎)|\p{Extended_Pictographic}️/u
const EMOJI_CODE_POINTS = new RegExp(SHOWN_AS_EMOJI, 'gu')
const STARTS_AS_TEXT = /^[\p{L}\p{N}]/u

function stripGrapheme(grapheme: string): string {
  if (KEYCAP.test(grapheme)) return ''
  if (!SHOWN_AS_EMOJI.test(grapheme)) return grapheme
  // A stray modifier attaches to the preceding letter (`a🏽`): strip the emoji, keep the letter.
  return STARTS_AS_TEXT.test(grapheme) ? grapheme.replace(EMOJI_CODE_POINTS, '') : ''
}

const stripEmoji = (value: string): string =>
  CANDIDATE.test(value) ? graphemes(value).map(stripGrapheme).join('') : value

export const emojiRule: CleanupRule = {
  removesContent: true,
  apply(nodes) {
    let changed = false
    const out = nodes.flatMap((node): Node[] => {
      if (node.type !== 'text') return [node]
      const value = stripEmoji(node.value)
      if (value === node.value) return [node]
      changed = true
      return value ? [text(value)] : []
    })
    return changed ? out : nodes
  }
}
