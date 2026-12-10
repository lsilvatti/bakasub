/** Han, Hiragana, Katakana, Hangul, and CJK punctuation: ~1 token per character. */
const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/gu

/**
 * Coarse token estimate for sizing chunks and `max_tokens` (not for billing: preflight uses a
 * real tokenizer). ~4 chars/token for alphabetic scripts, ~1 char/token for CJK.
 */
export function estimateTokens(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0
  const rest = [...text].length - cjk
  return cjk + Math.ceil(rest / 4)
}
