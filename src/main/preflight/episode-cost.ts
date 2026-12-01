import { REFERENCE_EPISODE } from '../../shared/reference-episode'
import type { ModelInfo } from '../llm/model-catalog'
import { computeContextHashes, type HashedUnit } from '../memory/context-hash'
import { srtFormat } from '../parsers/srt'
import { estimatePreflight } from './estimate'

/** Falas típicas de diálogo (comprimentos variados), repetidas em ordem fixa: determinístico. */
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

/** Legenda sintética (SRT) com o episódio de referência: falas em intervalos regulares. */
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
    // O falante só vem de formatos com ator (ASS). Aqui ele é aplicado direto, para o prompt
    // levar o mesmo rótulo que leva em um arquivo real.
    const units = computeContextHashes(doc).map((u, i) =>
      i % 3 === 0 ? { ...u, speaker: SPEAKERS[((i / 3) % SPEAKERS.length) | 0] } : u
    )
    reference = { doc, units }
  }
  return reference
}

/**
 * O que muda de um modelo para outro na contagem de tokens: o esquema JSON (`structuredOutputs`)
 * e se o tokenizer local é exato. O resto é igual, então a contagem roda uma vez por combinação.
 */
const tokenCache = new Map<string, ReturnType<typeof estimatePreflight>['tokens']>()

/**
 * Custo estimado, em US$, de um episódio de referência com este modelo. Usa o estimador do
 * preflight (o prompt real do BakaSub: contexto, glossário, falante e regras), com o preço do
 * catálogo do momento. É o meio da faixa de incerteza do estimador. `null` com preço dinâmico.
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
