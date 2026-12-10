import { Tiktoken } from 'js-tiktoken/lite'
import o200k_base from 'js-tiktoken/ranks/o200k_base'

/** Loaded lazily because the vocabulary is several MB and only preflight needs it. */
let encoder: Tiktoken | null = null
const enc = (): Tiktoken => (encoder ??= new Tiktoken(o200k_base))

/** Counts `o200k_base` tokens (exact for current OpenAI models; approximate for others). */
export function countTokens(text: string): number {
  return text ? enc().encode(text).length : 0
}

/** Chat framing overhead: ~4 tokens per message + 3 to prime the reply (OpenAI convention). */
export const PER_MESSAGE = 4
const REPLY_PRIMING = 3

export function countMessageTokens(messages: readonly { role: string; content: string }[]): number {
  return messages.reduce((n, m) => n + countTokens(m.content) + PER_MESSAGE, 0) + REPLY_PRIMING
}

/** Checks OpenRouter's `architecture.tokenizer`: only the GPT family matches `o200k_base`. */
export function isExactTokenizer(family: string | undefined): boolean {
  return family === 'GPT'
}
