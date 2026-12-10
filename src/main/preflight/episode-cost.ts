import { REFERENCE_EPISODE } from '../../shared/reference-episode'
import type { ModelInfo } from '../llm/model-catalog'
import { computeContextHashes, type HashedUnit } from '../memory/context-hash'
import { srtFormat } from '../parsers/srt'
import { estimatePreflight } from './estimate'

/** Typical dialogue lines of varying lengths, cycled deterministically. */
const POOL = [
  'Where were you last night?',
  'I told you, I was at the office until ten, and then I went straight home. Why does it matter?',
  'It matters.',
  "Look, I don't have time for this right now.",
  'Then make time. Everyone in this building is looking for you, and nobody will tell me why.',
  'Fine.',
  "You really think he'll show up after what happened at the station?",
  'He has no choice. If he runs, they will find him within a day.',
  'Okay, okay. Calm down.',
  "I can't believe you kept that from me for three years.",
  'Not here. Please.',
  "We'll talk about it tomorrow morning, once everyone has had some sleep.",
  'Did you hear that?',
  "It's just the wind. Come on, let's keep moving before it gets dark.",
  'Thank you for everything you did for us.',
  'Do you remember the first time we met? You were soaking wet and you had no idea where you were going.'
]
const SPEAKERS = ['Mark', 'Anna', 'Dr. Reyes']
const GLOSSARY = [
  { source: 'Reyes', target: 'Reyes' },
  { source: 'the station', target: 'a delegacia' },
  { source: 'Anna', rule: 'keep the name' }
]

const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
const stamp = (ms: number): string => {
  const s = Math.floor(ms / 1000)
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)},${pad(ms % 1000, 3)}`
}

/** Synthetic reference episode (SRT) with evenly spaced lines. */
function referenceDoc(): ReturnType<typeof srtFormat.parse> {
  const step = Math.floor((REFERENCE_EPISODE.minutes * 60_000) / REFERENCE_EPISODE.lines)
  const blocks = Array.from({ length: REFERENCE_EPISODE.lines }, (_, i) => {
    const start = i * step
    return `${i + 1}\n${stamp(start)} --> ${stamp(start + step - 500)}\n${POOL[(i * 7) % POOL.length]}\n`
  })
  return srtFormat.parse(blocks.join('\n'))
}

let reference: { doc: ReturnType<typeof referenceDoc>; units: HashedUnit[] } | null = null
function getReference(): NonNullable<typeof reference> {
  if (!reference) {
    const doc = referenceDoc()
    // Speakers normally come from actor-aware formats (ASS); assign them directly here so the
    // prompt includes the same speaker labels as a real file.
    const units = computeContextHashes(doc).map((u, i) =>
      i % 3 === 0 ? { ...u, speaker: SPEAKERS[((i / 3) % SPEAKERS.length) | 0] } : u
    )
    reference = { doc, units }
  }
  return reference
}

/**
 * Token counts only vary across models by JSON schema support (`structuredOutputs`) and whether
 * the local tokenizer is exact; cache once per combination.
 */
const tokenCache = new Map<string, ReturnType<typeof estimatePreflight>['tokens']>()

/**
 * Estimated USD cost of a reference episode on this model, using the real preflight estimator
 * (context, glossary, speakers, and rules) and current catalog pricing. Returns the midpoint of
 * the uncertainty range, or `null` for dynamic pricing.
 */
export function episodeCost(model: ModelInfo): number | null {
  if (!model.pricing) return null
  const key = `${model.structuredOutputs}|${model.tokenizer === 'GPT'}`
  let tokens = tokenCache.get(key)
  if (!tokens) {
    const { doc, units } = getReference()
    tokens = estimatePreflight({
      doc,
      preset: { glossary: GLOSSARY, prompt: '' },
      targetLang: 'pt-BR',
      sourceLang: 'en',
      model,
      lookup: { hits: new Map(), misses: units, copies: new Map() },
      catalogFetchedAt: null
    }).tokens
    tokenCache.set(key, tokens)
  }
  const mid = (r: { low: number; high: number }): number => (r.low + r.high) / 2
  return mid(tokens.input) * model.pricing.prompt + mid(tokens.output) * model.pricing.completion
}
