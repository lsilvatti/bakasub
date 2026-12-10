import type { JobWarning, PromptSummary } from '../../../shared/ipc-contract'
import { buildSystemPrompt, parseGlossary } from '../../llm/prompt-builder'
import { countTokens } from '../../preflight/token-counter'
import type { TranslationInput } from './translation-input'

/**
 * Builds the exact System Prompt that `translateDocument` will send (same `buildSystemPrompt` and
 * inputs) plus which blocks were included. Deterministic: saved during preflight and shown in job details.
 */
export function summarizePrompt(input: TranslationInput): PromptSummary {
  const glossary = parseGlossary(input.preset.glossary).entries
  const system = buildSystemPrompt({
    targetLang: input.targetLang,
    sourceLang: input.sourceLang,
    glossary,
    stylePrompt: input.preset.prompt,
    media: input.media
  })
  return {
    system,
    systemTokens: countTokens(system),
    glossaryEntries: glossary.length,
    style: !!input.preset.prompt.trim(),
    media: input.mediaSources
  }
}

/** Job warning emitted when requested media context could not be sent to the LLM. */
export function mediaWarning(input: TranslationInput): JobWarning | null {
  const { unavailable, notes } = input.mediaSources
  return unavailable ? { code: 'media-not-sent', notesSent: notes } : null
}
