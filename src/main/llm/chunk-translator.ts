import type { HashedUnit } from '../memory/context-hash'
import { validateTranslation, type InlineLexer, type Issue } from '../parsers'
import { inspectChunk, type GuardIssue, type GuardLine } from './chunk-guard'
import { buildContext, DEFAULT_CONTEXT_WINDOW, type SortedTimeline } from './chunker'
import { FatalLlmError, type LlmLog, type LlmSession, type SessionResponse } from './llm-session'
import { buildRepairMessage, buildTranslateMessage } from './prompt-builder'
import { reasoningStarved } from './reasoning'
import { parseTranslations } from './response-parser'
import { estimateTokens } from './token-estimate'

/** 1 tradução + 2 reparos. */
export const MAX_CONTENT_ATTEMPTS = 3
/** Divisões por moderação até isolar a(s) linha(s) bloqueada(s). */
const MAX_MODERATION_SPLITS = 3
/**
 * Divisões por `finish_reason: length` (resposta visível cortada). No teto, a rodada cortada
 * passa a gastar tentativa de conteúdo: o chunk termina em no máximo `MAX_CONTENT_ATTEMPTS`
 * rodadas por folha em vez de dividir até linhas soltas (O(N) requisições).
 */
export const MAX_LENGTH_SPLITS = 3
const RESPONSE_LOG_LIMIT = 2048
/** Folga de `max_tokens` para modelos cujo raciocínio não pode ser desligado. */
export const REASONING_SLACK_TOKENS = 1024
/**
 * Teto do multiplicador de orçamento quando o raciocínio esgota `max_tokens` (1x -> 2x -> 4x):
 * no máximo 2 requisições extras antes de `LLM_REASONING_BUDGET`.
 */
export const MAX_BUDGET_FACTOR = 4

export type LineFailureReason = 'UNTRANSLATED_VALIDATION_FAILED' | 'UNTRANSLATED_CONTENT_FILTERED'

export interface LineFailure {
  readonly cueId: number
  readonly reason: LineFailureReason
  readonly issues: readonly Issue[]
}

export interface ChunkSink {
  /** Traduções validadas de uma rodada (o chamador grava no Job Memory). */
  accept(entries: readonly { unit: HashedUnit; translated: string }[]): Promise<void>
  fail(failure: LineFailure): void
}

interface Attempt {
  count: number
  returned: string | null
  /** Do validador de marcadores ou da guarda de conteúdo (`chunk-guard`). */
  issues: (Issue | GuardIssue)[]
}

type Entry = { unit: HashedUnit; translated: string }

/** Profundidade de divisão por motivo; cada um tem seu teto. */
interface SplitDepth {
  moderation: number
  length: number
}

/**
 * Ciclo de um chunk: traduzir -> validar por linha (marcadores, depois a guarda de conteúdo:
 * duplicação em bloco, eco, razão de tamanho) -> aceitar as válidas -> reparar só as inválidas
 * (até 3 tentativas por linha; na última, problemas só da guarda são aceitos com aviso).
 * `length` com a saída gasta em raciocínio repete o mesmo chunk com orçamento maior; `length`
 * com texto longo divide ao meio; moderação divide até isolar. Sequencial: cada rodada usa as
 * traduções já conhecidas como contexto.
 */
export class ChunkTranslator {
  /**
   * Multiplicador do `max_tokens`. Sobe (2x, até `MAX_BUDGET_FACTOR`) quando o raciocínio esgota
   * o orçamento e fica para os próximos chunks da lane: o mesmo modelo vai raciocinar parecido,
   * e `max_tokens` é teto, não cobrança.
   */
  private budgetFactor = 1

  constructor(
    private readonly session: LlmSession,
    private readonly env: {
      system: string
      timeline: SortedTimeline
      known: Map<number, string>
      lexInline: InlineLexer
      maxCompletionTokens: number | null
      /** Idiomas do job: a guarda só checa eco e tamanho quando os dois são conhecidos e diferem. */
      sourceLang?: string
      targetLang: string
      /** Tokens somados ao `max_tokens` quando o raciocínio não pode ser desligado. */
      reasoningSlack?: number
      log: LlmLog
    },
    private readonly sink: ChunkSink
  ) {}

  run(lines: readonly HashedUnit[]): Promise<void> {
    return this.runLines(lines, { moderation: 0, length: 0 }, new Map())
  }

  /**
   * `attempts` é do chunk inteiro: as divisões recebem o mesmo mapa, então uma linha não ganha
   * tentativas novas só por cair numa metade.
   */
  private async runLines(
    lines: readonly HashedUnit[],
    depth: SplitDepth,
    attempts: Map<number, Attempt>
  ): Promise<void> {
    for (const u of lines)
      if (!attempts.has(u.cueId)) attempts.set(u.cueId, { count: 0, returned: null, issues: [] })
    let pending = [...lines]
    /** Já aceitas nesta chamada: entram na checagem de duplicação das rodadas seguintes. */
    const acceptedHere: GuardLine[] = []
    const accept = async (entries: Entry[]): Promise<void> => {
      await this.acceptAll(entries)
      for (const e of entries) acceptedHere.push(guardLine(e))
    }

    while (pending.length > 0) {
      const repair = pending.some((u) => attempts.get(u.cueId)!.count > 0)
      const maxTokens = this.maxTokens(pending)
      const res = await this.session.request(
        [
          { role: 'system', content: this.env.system },
          { role: 'user', content: this.message(pending, attempts, repair) }
        ],
        pending.map((u) => u.cueId),
        maxTokens
      )

      if (res.type === 'moderated') {
        if (pending.length > 1 && depth.moderation < MAX_MODERATION_SPLITS) {
          const next = { ...depth, moderation: depth.moderation + 1 }
          for (const half of halves(pending)) await this.runLines(half, next, attempts)
        } else
          for (const u of pending)
            this.sink.fail({ cueId: u.cueId, reason: 'UNTRANSLATED_CONTENT_FILTERED', issues: [] })
        return
      }

      if (res.finishReason === 'length' && reasoningStarved(res, estimateTokens)) {
        // Dividir não resolve: cada metade raciocina de novo e repete System + <context>.
        // Mesmo chunk, orçamento maior, sem gastar tentativa de conteúdo.
        if (this.grow(pending, maxTokens)) {
          this.env.log.warn(
            `reasoning used the output budget (reasoning=${res.reasoningTokens ?? '?'}/` +
              `${res.completionTokens ?? '?'} tokens, max_tokens=${maxTokens}); ` +
              `retrying ${pending.length} lines with budget x${this.budgetFactor}`
          )
          continue
        }
        throw new FatalLlmError(
          'LLM_REASONING_BUDGET',
          `The model spent its output budget on reasoning (reasoning=${res.reasoningTokens ?? '?'}/` +
            `${res.completionTokens ?? '?'} tokens at max_tokens=${maxTokens})`
        )
      }

      const parsed = parseTranslations(
        res.content,
        pending.map((u) => u.cueId)
      )

      if (res.finishReason === 'length' && pending.length > 1 && depth.length < MAX_LENGTH_SPLITS) {
        // Resposta cortada: aceita as linhas completas e válidas antes do corte (sem gastar
        // tentativa) e divide só o resto ao meio. No teto, cai na rodada normal abaixo, que aceita
        // o que veio e gasta tentativa do resto.
        const valid: Entry[] = []
        if (parsed.ok)
          for (const u of pending) {
            const value = parsed.values.get(u.cueId)
            if (
              value !== undefined &&
              validateTranslation(u.unit, value, this.env.lexInline).length === 0
            )
              valid.push({ unit: u, translated: value })
          }
        // Sem tentativa para gastar: o que a guarda segura vai para a divisão junto com o resto.
        const held = this.guard(valid, acceptedHere)
        const kept = valid.filter((e) => !held.has(e.unit.cueId))
        if (held.size)
          this.env.log.warn(`content guard held truncated lines: [${formatHeld(held)}]`)
        this.env.log.warn(
          `truncated response: kept ${kept.length}/${pending.length} lines, splitting the rest ` +
            describe(res)
        )
        this.logContent(res)
        await accept(kept)
        const keptIds = new Set(kept.map((e) => e.unit.cueId))
        const rest = pending.filter((u) => !keptIds.has(u.cueId))
        if (rest.length > 1) {
          const next = { ...depth, length: depth.length + 1 }
          for (const half of halves(rest)) await this.runLines(half, next, attempts)
          return
        }
        // Uma linha só: nada a dividir; segue nesta chamada (mesmas tentativas, mesmo contexto
        // de duplicação).
        pending = rest
        continue
      }

      const accepted: Entry[] = []
      if (!parsed.ok) {
        this.env.log.warn(`unparseable response (${parsed.problem}) ${describe(res)}`)
        this.logContent(res)
        for (const u of pending) {
          const a = attempts.get(u.cueId)!
          a.count++
          // Sem nada aproveitável: a próxima rodada usa o prompt de tradução, não o de reparo.
          a.returned = null
          a.issues = []
        }
      } else {
        if (parsed.extra.length) this.env.log.debug(`ignored extra ids: ${parsed.extra.join(',')}`)
        const problems: string[] = []
        const valid: Entry[] = []
        for (const u of pending) {
          const a = attempts.get(u.cueId)!
          a.count++
          const value = parsed.values.get(u.cueId)
          if (value === undefined) {
            a.returned = ''
            a.issues = []
            problems.push(`${u.cueId}:MISSING`)
            continue
          }
          const issues = validateTranslation(u.unit, value, this.env.lexInline)
          if (issues.length === 0) valid.push({ unit: u, translated: value })
          else {
            a.returned = value
            a.issues = issues
            problems.push(`${u.cueId}:${issues.map(formatIssue).join('+')}`)
          }
        }
        const held = this.guard(valid, acceptedHere)
        const waived: string[] = []
        for (const e of valid) {
          const soft = held.get(e.unit.cueId)
          if (!soft) {
            accepted.push(e)
            continue
          }
          const a = attempts.get(e.unit.cueId)!
          const codes = `${e.unit.cueId}:${soft.map(formatIssue).join('+')}`
          if (a.count >= MAX_CONTENT_ATTEMPTS) {
            // Pode ser legítimo (citação no original, falas que coincidem): melhor que falhar.
            accepted.push(e)
            waived.push(codes)
            continue
          }
          a.returned = e.translated
          a.issues = soft
          problems.push(codes)
        }
        if (waived.length)
          this.env.log.warn(
            `content guard: accepted on the last attempt despite [${waived.join(' ')}] ${describe(res)}`
          )
        if (parsed.truncated)
          this.env.log.warn(
            `truncated response: recovered ${parsed.values.size}/${pending.length} lines ${describe(res)}`
          )
        if (accepted.length < pending.length) {
          this.env.log.warn(
            `invalid lines in response: ${pending.length - accepted.length}/${pending.length} ` +
              `[${problems.join(' ')}]` +
              (parsed.extra.length ? ` extra=${parsed.extra.length}` : '') +
              ` ${describe(res)}`
          )
          this.logContent(res)
        }
      }

      await accept(accepted)

      const done = new Set(accepted.map((e) => e.unit.cueId))
      const next: HashedUnit[] = []
      for (const u of pending) {
        if (done.has(u.cueId)) continue
        const a = attempts.get(u.cueId)!
        if (a.count >= MAX_CONTENT_ATTEMPTS)
          this.sink.fail({
            cueId: u.cueId,
            reason: 'UNTRANSLATED_VALIDATION_FAILED',
            // Problemas só da guarda nunca chegam aqui (são aceitos na última tentativa).
            issues: a.issues.filter(isMarkerIssue)
          })
        else next.push(u)
      }
      pending = next
    }
  }

  private guard(
    round: readonly Entry[],
    accepted: readonly GuardLine[]
  ): Map<number, GuardIssue[]> {
    if (!round.length) return new Map()
    return inspectChunk(round.map(guardLine), accepted, {
      sourceLang: this.env.sourceLang,
      targetLang: this.env.targetLang
    })
  }

  private async acceptAll(entries: Entry[]): Promise<void> {
    if (!entries.length) return
    await this.sink.accept(entries)
    for (const e of entries) this.env.known.set(e.unit.cueId, e.translated)
  }

  /** Texto da legenda só em `debug`. */
  private logContent(res: OkResponse): void {
    this.env.log.debug(`response content: ${res.content.slice(0, RESPONSE_LOG_LIMIT)}`)
  }

  private message(
    pending: readonly HashedUnit[],
    attempts: ReadonlyMap<number, Attempt>,
    repair: boolean
  ): string {
    const context = buildContext(this.env.timeline, pending, this.env.known, DEFAULT_CONTEXT_WINDOW)
    const hasFeedback = pending.some((u) => attempts.get(u.cueId)!.returned !== null)
    if (repair && hasFeedback)
      return buildRepairMessage({
        context,
        failures: pending.map((u) => ({
          unit: u.unit,
          speaker: u.speaker,
          returned: attempts.get(u.cueId)!.returned,
          issues: attempts.get(u.cueId)!.issues
        }))
      })
    return buildTranslateMessage({
      context,
      targets: pending.map((u) => ({ cueId: u.cueId, payload: u.unit.payload, speaker: u.speaker }))
    })
  }

  /**
   * ~2,5× o `<target>` + overhead do JSON, com piso, + folga de raciocínio, vezes o
   * `budgetFactor`; limitado pelo máximo do modelo.
   */
  private maxTokens(pending: readonly HashedUnit[]): number {
    const target = pending.reduce((n, u) => n + estimateTokens(u.unit.payload), 0)
    const base =
      Math.max(256, Math.ceil(target * 2.5) + pending.length * 8) + (this.env.reasoningSlack ?? 0)
    const want = base * this.budgetFactor
    return this.env.maxCompletionTokens ? Math.min(want, this.env.maxCompletionTokens) : want
  }

  /** Dobra o orçamento, se ainda cabe (teto do fator e do modelo). `false` = não há para onde subir. */
  private grow(pending: readonly HashedUnit[], current: number): boolean {
    while (this.budgetFactor < MAX_BUDGET_FACTOR) {
      this.budgetFactor = Math.min(this.budgetFactor * 2, MAX_BUDGET_FACTOR)
      if (this.maxTokens(pending) > current) return true
    }
    return false
  }
}

type OkResponse = Extract<SessionResponse, { type: 'ok' }>

/** Campos de diagnóstico de uma resposta (sem conteúdo da legenda). */
export function describe(res: OkResponse): string {
  return (
    `model=${res.model} provider=${res.provider ?? '?'} mode=${res.mode} ` +
    `finish=${res.finishReason ?? '-'} out=${res.completionTokens ?? '?'} ` +
    `reasoning_tokens=${res.reasoningTokens ?? '?'} cached=${res.cachedTokens ?? '?'} ` +
    `reasoning_streamed=${res.reasoningChars > 0 ? `${res.reasoningChars}ch` : 'no'} ` +
    `chars=${res.content.length}`
  )
}

function guardLine(e: Entry): GuardLine {
  return { cueId: e.unit.cueId, plain: e.unit.plain, translated: e.translated }
}

const GUARD_CODES: ReadonlySet<string> = new Set<GuardIssue['code']>([
  'DUPLICATE_TRANSLATION',
  'MISALIGNED_ANSWER',
  'UNTRANSLATED_ECHO',
  'LENGTH_RATIO'
])

function isMarkerIssue(i: Issue | GuardIssue): i is Issue {
  return !GUARD_CODES.has(i.code)
}

function formatHeld(held: ReadonlyMap<number, readonly GuardIssue[]>): string {
  return [...held].map(([id, issues]) => `${id}:${issues.map(formatIssue).join('+')}`).join(' ')
}

function formatIssue(i: Issue | GuardIssue): string {
  if (!isMarkerIssue(i)) {
    if (i.code === 'DUPLICATE_TRANSLATION') return `${i.code}(id=${i.id})`
    if (i.code === 'LENGTH_RATIO') return `${i.code}(${i.direction})`
    return i.code
  }
  const extra = [
    i.id !== undefined ? `id=${i.id}` : null,
    i.expected !== undefined ? `expected=${i.expected}` : null,
    i.actual !== undefined ? `actual=${i.actual}` : null
  ].filter(Boolean)
  return extra.length ? `${i.code}(${extra.join(',')})` : i.code
}

function halves<T>(xs: readonly T[]): T[][] {
  const mid = Math.ceil(xs.length / 2)
  return [xs.slice(0, mid), xs.slice(mid)]
}
