import { runWithJob } from '../logging/job-context'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  Job,
  JobCreateRequest,
  JobHistoryPage,
  JobHistoryRequest,
  JobLogExcerpt,
  JobMemoryMode,
  JobProgress,
  JobProgressEvent,
  JobPurgeRequest,
  JobPurgeResult,
  JobStatus,
  PreflightEstimate
} from '../../shared/ipc-contract'
import type { JobRepository, JobRow } from '../database/repositories/job.repository'
import { mediaSummary } from './media-summary'
import { translationSummary } from './translation-summary'
import { AppError } from '../errors'
import { TranslationCancelled } from '../llm/translate-document'
import { fileArtifact, isStepComplete, type Artifacts, type RepeatKeys } from './artifacts'
import type { RunHooks, RunOutcome } from './job-runner'
import { StepFailure } from './job-runner'
import {
  jobMemoryMode,
  resolveJobSpec,
  specInputPaths,
  type JobSpec,
  type PresetSource,
  type MediaLookupSource
} from './job-spec'
import { archivedArtifacts } from './archive'
import { cancelledLineRetryResult } from './line-retry'
import { createThrottle, type Throttle } from './throttle'
import { heldForWarmup, warmupLaneShare } from './warmup'

const TERMINAL: ReadonlySet<JobStatus> = new Set([
  'completed',
  'completed-with-warnings',
  'failed',
  'cancelled',
  'interrupted'
])
/** "Concluídos" da fila: terminais que não pedem ação (falhas/interrompidos ficam). */
const FINISHED: readonly JobStatus[] = ['completed', 'completed-with-warnings', 'cancelled']
const RETRYABLE: ReadonlySet<JobStatus> = new Set(['failed', 'cancelled', 'interrupted'])
const COMPLETED: ReadonlySet<JobStatus> = new Set(['completed', 'completed-with-warnings'])
/** Ainda podem ler as suas entradas: na fila, rodando, aguardando ou à espera de um retry. */
const MAY_RUN: readonly JobStatus[] = [
  'queued',
  'running',
  'awaiting-confirmation',
  'failed',
  'cancelled',
  'interrupted'
]
const PROGRESS_THROTTLE_MS = 250
const WORKDIR_RETENTION_MS = 7 * 86_400_000
/** Jobs lidos e arquivados por transação em `clearFinished`. */
const ARCHIVE_CHUNK = 100
/** Ids apagados por DELETE em `purge` por idade. */
const PURGE_CHUNK = 500

export interface JobRunnerLike {
  run(
    input: { spec: JobSpec; artifacts: Artifacts; workDir: string },
    hooks: RunHooks
  ): Promise<RunOutcome>
}

export interface JobManagerDeps {
  readonly repo: JobRepository
  readonly runner: JobRunnerLike
  readonly presets: PresetSource
  /** Contexto do TMDB pedido pela UI, congelado no spec. Opcional. */
  readonly media?: MediaLookupSource
  /** `userData/cache/jobs`. */
  readonly workRoot: string
  readonly concurrency: () => Promise<number> | number
  readonly emit: (event: JobProgressEvent) => void
  readonly log?: {
    info(m: string): void
    warn(m: string): void
    error(m: string, e?: unknown): void
  }
  readonly newId?: () => string
  readonly now?: () => number
  /**
   * Resumo dos avisos e erros do job no log, pedido depois do estado terminal. Falhar ou demorar
   * não afeta o job.
   */
  readonly logExcerpt?: (jobId: string) => Promise<JobLogExcerpt>
  /** Lotes sem nenhum job (nem arquivado) saem com a coleta periódica. */
  readonly batches?: { deleteOrphans(): Promise<string[]> }
}

/** Estimativa de um job de lote que aguarda confirmação (projeção de `awaitingPreflights`). */
export interface AwaitingPreflight {
  readonly jobId: string
  readonly batchId: string
  /** `null` = sem estimativa (ainda não gravada ou job antigo). */
  readonly estimate: PreflightEstimate | null
  readonly repeats?: RepeatKeys
}

interface Running {
  readonly controller: AbortController
  readonly done: Promise<void>
  readonly throttle: Throttle<JobProgressEvent>
}

function toDto(r: JobRow): Job {
  const spec = r.spec as { source?: string }
  const media = mediaSummary(r.spec)
  const memory = jobMemoryMode(r.spec)
  const translation = translationSummary(r.spec, r.artifacts)
  return {
    id: r.id,
    kind: r.kind,
    batchId: r.batchId ?? null,
    status: r.status,
    step: r.step ?? null,
    source: spec.source ? basename(spec.source) : '',
    progress: r.progress,
    ...(media ? { media } : {}),
    ...(translation ? { translation } : {}),
    ...(memory ? { memory } : {}),
    result: r.result ?? null,
    error: r.error ?? null,
    attempt: r.attempt,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    ...(r.archivedAt ? { archivedAt: r.archivedAt.toISOString() } : {})
  }
}

/**
 * Cópia dos artefatos sem as chaves de repetição do preflight: só servem ao total do lote enquanto
 * o job aguarda confirmação (`batch-preflight.ts`) e pesam uma entrada por fala enviada à IA.
 */
function withoutRepeats(raw: unknown): Artifacts {
  const a = structuredClone((raw ?? {}) as Artifacts)
  if (a.preflight) delete a.preflight.repeats
  return a
}

/** Cópia dos artefatos sem as etapas dadas (refeitas na próxima execução). */
function withoutSteps(raw: unknown, steps: readonly (keyof Artifacts)[]): Artifacts {
  const a = structuredClone((raw ?? {}) as Artifacts)
  for (const s of steps) delete a[s]
  return a
}

/**
 * Retry sem trocar `memory`: se a tradução não terminou, o preflight é refeito. As falas traduzidas
 * antes da falha já estão na Job Memory e o custo real conta só a nova tentativa, então a estimativa
 * antiga (cheia) não seria comparável a ele. Uma estimativa já aceita (confirmada ou automática) não
 * para de novo para confirmação (`preconfirmed`). `null` = artefatos ficam como estão.
 */
async function reestimateUnfinished(raw: unknown): Promise<Artifacts | null> {
  const a = (raw ?? {}) as Artifacts
  if (!a.preflight || (await isStepComplete('translate', a))) return null
  const accepted = a.preflight.estimate.decision !== 'needs-confirmation'
  const next = withoutSteps(a, ['preflight', 'translate'])
  if (accepted) next.preconfirmed = true
  return next
}

/**
 * Tradução que deixou falas no original: o workdir (com a tradução) fica, para a nova tentativa
 * só dessas falas (`retryLines`). Some com a limpeza dos 7 dias, como o de qualquer job terminal.
 */
function keepsTranslation(kind: JobRow['kind'], result: Job['result']): boolean {
  return (kind === 'translate' || kind === 'pipeline') && (result?.failedLines?.length ?? 0) > 0
}

/** Arquivado não retoma: os artefatos de etapa e o workdir se foram (`archivedArtifacts`). */
function assertNotArchived(row: JobRow): void {
  if (row.archivedAt) throw new AppError('JOB_ARCHIVED', `Job ${row.id} is archived`)
}

function isCancellation(err: unknown): boolean {
  return (
    err instanceof TranslationCancelled || (err instanceof AppError && err.code === 'CANCELLED')
  )
}

/**
 * Fila de jobs: FIFO com concorrência limitada, estado persistido em cada transição,
 * cancelamento via `AbortController` por job, retry por etapa e shutdown que marca como
 * `interrupted` o que não terminou. Ver `docs/jobs.md`.
 */
export class JobManager {
  private readonly running = new Map<string, Running>()
  private pumping: Promise<void> = Promise.resolve()
  private disposed = false
  /**
   * Shutdown encerrou a espera (`dispose` retornou ou estourou o prazo): o banco pode fechar a
   * qualquer momento. Callbacks tardios dos jobs (acordados pelo kill dos sidecars) não leem,
   * não escrevem e não emitem mais nada; o boot seguinte trata o que ficou `running`.
   */
  private sealed = false
  /** Cauda da fila de escritas de cada job em execução: tudo que o job grava passa em ordem. */
  private readonly writeTails = new Map<string, Promise<void>>()
  /** Último progresso por gravar de cada job (coalescido: só o mais recente interessa). */
  private readonly progressSlots = new Map<string, JobProgress>()
  private readonly log: NonNullable<JobManagerDeps['log']>
  private readonly newId: () => string
  private readonly now: () => number

  constructor(private readonly deps: JobManagerDeps) {
    const noop = (): void => undefined
    this.log = deps.log ?? { info: noop, warn: noop, error: noop }
    this.newId = deps.newId ?? randomUUID
    this.now = deps.now ?? Date.now
  }

  /** Boot: recupera o estado e faz a coleta de lixo, depois começa a consumir a fila. */
  async init(): Promise<void> {
    const n = await this.deps.repo.markInterrupted()
    if (n) this.log.warn(`${n} job(s) were interrupted by the last shutdown`)
    await mkdir(this.deps.workRoot, { recursive: true })
    await this.collectGarbage()
    this.pump()
  }

  /**
   * Remove diretórios de trabalho órfãos, vencidos ou de jobs arquivados e lotes sem nenhum job. No boot e na manutenção
   * periódica (`maintenance/periodic-maintenance.ts`), que só a chama com a fila ociosa.
   */
  async collectGarbage(): Promise<void> {
    if (this.disposed) return
    await this.collectWorkDirs()
    await this.deleteOrphanBatches()
  }

  async create(request: JobCreateRequest): Promise<Job> {
    if (this.disposed) throw new AppError('CANCELLED', 'Shutting down')
    const spec = await resolveJobSpec(request, this.deps.presets, this.deps.media)
    const row = await this.deps.repo.insert({
      id: this.newId(),
      kind: spec.kind,
      spec,
      status: 'queued'
    })
    this.pump()
    return toDto(row)
  }

  async list(): Promise<Job[]> {
    return (await this.deps.repo.list()).map(toDto)
  }

  /**
   * Histórico paginado: jobs terminais, arquivados ou ainda na Fila (ver `JobRepository.historyPage`).
   */
  async history(req: JobHistoryRequest): Promise<JobHistoryPage> {
    const { total, rows } = await this.deps.repo.historyPage({
      limit: req.limit,
      offset: req.offset,
      statuses: req.status ? [req.status] : [...TERMINAL],
      ...(req.from ? { from: new Date(req.from) } : {}),
      ...(req.to ? { to: new Date(req.to) } : {}),
      ...(req.query ? { query: req.query } : {})
    })
    const items = rows.map(toDto)
    return { total, items, hasMore: req.offset + items.length < total }
  }

  /**
   * Apaga de vez (linha e o que sobrou do workdir). Por id: qualquer job terminal, arquivado ou
   * ainda na Fila; ativo é recusado. Por idade: só os arquivados há mais de N dias. O custo sai de
   * `/api/v1/stats`, de propósito. Lotes que ficam sem job saem com a coleta periódica.
   */
  async purge(req: JobPurgeRequest): Promise<JobPurgeResult> {
    if ('id' in req) {
      const row = await this.row(req.id)
      if (!TERMINAL.has(row.status) || this.running.has(row.id))
        throw new AppError('JOB_INVALID_STATE', `Job ${row.id} is ${row.status}`)
      return { deleted: (await this.deletePermanently([row.id])).length }
    }
    const cutoff = new Date(this.now() - req.olderThanDays * 86_400_000)
    const ids = (await this.deps.repo.archivedIdsBefore(cutoff)).filter(
      (id) => !this.running.has(id)
    )
    let deleted = 0
    for (let i = 0; i < ids.length; i += PURGE_CHUNK)
      deleted += (await this.deletePermanently(ids.slice(i, i + PURGE_CHUNK))).length
    return { deleted }
  }

  /** Linha primeiro (só terminais), depois o diretório: sem linha, nada mais o aponta. */
  private async deletePermanently(ids: readonly string[]): Promise<string[]> {
    const deleted = await this.deps.repo.deleteTerminal(ids, [...TERMINAL])
    await Promise.allSettled(
      deleted.map((id) => rm(this.workDir(id), { recursive: true, force: true }))
    )
    return deleted
  }

  /** Todos os jobs de um lote, sem o teto de `list()` (lotes de até 2.000 arquivos). */
  async listByBatch(batchId: string): Promise<Job[]> {
    return (await this.deps.repo.byBatch(batchId)).map(toDto)
  }

  /**
   * Estimativas dos jobs em `awaiting-confirmation` dos lotes dados, com as chaves de repetição
   * (que ficam só no artefato), numa única projeção leve: o total do lote sem N+1.
   */
  async awaitingPreflights(batchIds: readonly string[]): Promise<AwaitingPreflight[]> {
    return (await this.deps.repo.awaitingPreflights(batchIds)).map((r) => ({
      jobId: r.id,
      batchId: r.batchId,
      estimate: (r.estimate as PreflightEstimate | null) ?? null,
      ...(r.repeats ? { repeats: r.repeats as RepeatKeys } : {})
    }))
  }

  /** Colunas leves de todos os jobs para métricas da API read-only. */
  statsRows(): Promise<Pick<JobRow, 'status' | 'progress' | 'result' | 'archivedAt'>[]> {
    return this.deps.repo.statsRows()
  }

  /** Muda quando qualquer job é criado, alterado ou removido (ver `JobRepository`). */
  statsFingerprint(): Promise<string> {
    return this.deps.repo.statsFingerprint()
  }

  /** Página de jobs mais recentes (sem expor `JobManager` interno à camada HTTP). */
  listPage(opts: {
    limit: number
    offset: number
    status?: JobStatus
  }): Promise<{ total: number; rows: JobRow[] }> {
    return this.deps.repo.listPage(opts)
  }

  async get(id: string): Promise<Job> {
    return toDto(await this.row(id))
  }

  async cancel(id: string): Promise<Job> {
    const row = await this.row(id)
    const run = this.running.get(id)
    if (run) {
      run.controller.abort()
      await run.done
    } else if (row.status === 'queued' || row.status === 'awaiting-confirmation') {
      if (await this.restoreLineRetry(id, undefined)) return this.get(id)
      await this.deps.repo.update(id, {
        status: 'cancelled',
        finishedAt: new Date(this.now()),
        ...(row.status === 'awaiting-confirmation'
          ? { artifacts: withoutRepeats(row.artifacts) as Record<string, unknown> }
          : {})
      })
      this.emitNow(id, 'cancelled', row.progress)
      // O 1º arquivo de um grupo de cache cancelado na fila libera os demais (`warmup.ts`).
      this.pump()
    } else throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    return this.get(id)
  }

  /** `awaiting-confirmation` -> fila, com a decisão do preflight marcada como confirmada. */
  async confirm(id: string): Promise<Job> {
    const row = await this.row(id)
    if (row.status !== 'awaiting-confirmation')
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    await this.markConfirmed(row)
    this.pump()
    return this.get(id)
  }

  /**
   * Confirma vários de uma vez (lote) e só então consome a fila: confirmando um a um, a fila podia
   * pegar um arquivo do lote antes de o 1º do grupo voltar à fila e soltá-lo sem aquecimento.
   * Os que já não aguardam confirmação são ignorados.
   */
  async confirmMany(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const row = await this.deps.repo.get(id)
      if (row?.status === 'awaiting-confirmation') await this.markConfirmed(row)
    }
    this.pump()
  }

  private async markConfirmed(row: JobRow): Promise<void> {
    const artifacts = withoutRepeats(row.artifacts)
    if (artifacts.preflight) artifacts.preflight.estimate.decision = 'confirmed'
    await this.deps.repo.update(row.id, {
      status: 'queued',
      artifacts: artifacts as Record<string, unknown>
    })
  }

  /**
   * Dispensa as sugestões de consistência de termos de um job terminal: grava a flag no
   * resultado (idempotente). O preset não é tocado; um retry gera um relatório novo, sem a flag.
   */
  async dismissConsistency(id: string): Promise<Job> {
    const row = await this.row(id)
    if (!TERMINAL.has(row.status) || this.running.has(id) || !row.result?.consistency)
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    if (!row.result.consistencyDismissed)
      await this.deps.repo.update(id, { result: { ...row.result, consistencyDismissed: true } })
    return this.get(id)
  }

  /** Estimativa + cobertura completa guardadas pela etapa de preflight. */
  async preflight(id: string): Promise<Artifacts['preflight'] | null> {
    const row = await this.row(id)
    return (row.artifacts as Artifacts).preflight ?? null
  }

  /**
   * Volta à fila retomando da primeira etapa incompleta. `memory` ausente = a escolha original;
   * trocar descarta preflight e tradução (estimativa e cache mudam), mantendo probe/extração.
   * Sem troca, uma tradução inacabada também refaz o preflight (`reestimateUnfinished`).
   */
  async retry(id: string, memory?: JobMemoryMode): Promise<Job> {
    const row = await this.row(id)
    assertNotArchived(row)
    if (!RETRYABLE.has(row.status) || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    await this.requeue(row, memory)
    this.pump()
    return this.get(id)
  }

  /**
   * `retry` de vários jobs (lote), com a escolha original de cache de cada um, e só então consome
   * a fila: como em `confirmMany`, a fila não pega um arquivo do lote antes de os outros voltarem
   * (o aquecimento do grupo de cache vê todos). Os que não estão mais em estado de retry são
   * ignorados. Devolve os ids que voltaram à fila.
   */
  async retryMany(ids: readonly string[]): Promise<string[]> {
    const requeued: string[] = []
    for (const id of ids) {
      const row = await this.deps.repo.get(id)
      if (!row || row.archivedAt || !RETRYABLE.has(row.status) || this.running.has(id)) continue
      await this.requeue(row)
      requeued.push(id)
    }
    this.pump()
    return requeued
  }

  private async requeue(row: JobRow, memory?: JobMemoryMode): Promise<void> {
    const change = this.memoryChange(row, memory)
    const artifacts = change
      ? withoutSteps(row.artifacts, ['preflight', 'translate'])
      : await reestimateUnfinished(row.artifacts)
    await this.deps.repo.update(row.id, {
      ...(change ? { spec: change.spec } : {}),
      ...(artifacts ? { artifacts: artifacts as Record<string, unknown> } : {}),
      status: 'queued',
      attempt: row.attempt + 1,
      error: null,
      result: null,
      finishedAt: null,
      progress: { step: null }
    })
  }

  /**
   * Traduz de novo, sem o cache, o arquivo de um job concluído: um job novo com o spec congelado
   * (preset, modelo, contexto do TMDB, saída) e `memory: 'skip'`, que substitui no lugar as saídas
   * que ainda existem (`artifacts.replace`). Paga o arquivo inteiro, então passa pela decisão do
   * preflight como qualquer job; fora do lote, já que o lote acabou.
   */
  async retranslate(id: string): Promise<Job> {
    if (this.disposed) throw new AppError('CANCELLED', 'Shutting down')
    const row = await this.row(id)
    assertNotArchived(row)
    if (!COMPLETED.has(row.status) || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    const spec = row.spec as JobSpec
    if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
      throw new AppError('INVALID_INPUT', `Job ${id} (${row.kind}) does not translate`)
    const artifacts = (row.artifacts ?? {}) as Artifacts
    const replace = {
      ...((await exists(row.result?.subtitle)) ? { subtitle: row.result!.subtitle! } : {}),
      ...((await exists(artifacts.mux?.output)) ? { mkv: artifacts.mux!.output } : {})
    }
    const next = await this.deps.repo.insert({
      id: this.newId(),
      kind: spec.kind,
      spec: { ...spec, memory: 'skip', deferConfirmToBatch: false } as JobSpec,
      status: 'queued',
      ...(Object.keys(replace).length ? { artifacts: { replace } } : {})
    })
    this.pump()
    return toDto(next)
  }

  /**
   * Nova tentativa só das falas que ficaram no original. A tradução do job vira o arquivo de
   * partida (`patch.base`); preflight e tradução são refeitos só para essas falas e o job para
   * sempre na confirmação, com o custo delas. As saídas de antes são substituídas no lugar.
   * Cancelar (antes ou durante) devolve o job ao resultado de antes (`restoreLineRetry`).
   */
  async retryLines(id: string, model?: string): Promise<Job> {
    const row = await this.row(id)
    assertNotArchived(row)
    const failed = row.result?.failedLines ?? []
    if (row.status !== 'completed-with-warnings' || this.running.has(id) || !failed.length)
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    const spec = row.spec as JobSpec
    if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
      throw new AppError('INVALID_INPUT', `Job ${id} (${row.kind}) does not translate`)
    const artifacts = (row.artifacts ?? {}) as Artifacts
    const translated = artifacts.translate
    if (!translated || !(await isStepComplete('translate', artifacts)))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} no longer keeps its translation`)

    // Cópia de partida fora do caminho que a nova tradução vai gravar.
    const basePath = join(this.workDir(id), `patch-base.${translated.file.format}`)
    await rename(translated.file.path, basePath)
    const base = { ...(await fileArtifact(basePath)), format: translated.file.format }
    const previous: Omit<Artifacts, 'patch'> = {
      ...artifacts,
      translate: { ...translated, file: base }
    }
    delete (previous as Artifacts).patch
    const next = withoutSteps(previous, ['preflight', 'translate', 'write', 'mux'])
    delete next.preconfirmed
    next.reestimate = true
    next.patch = {
      base,
      cueIds: [...new Set(failed.map((f) => f.cueId))],
      previous: {
        status: 'completed-with-warnings',
        result: row.result!,
        artifacts: previous,
        ...(artifacts.write?.outputs[0] && row.result?.subtitle
          ? { subtitle: row.result.subtitle }
          : {}),
        ...(artifacts.mux ? { mkv: artifacts.mux.output } : {})
      }
    }
    const modelSpec = model ? this.modelChange(row, model)?.spec : undefined
    // O lote já acabou: a confirmação desta tentativa é do job, não do total do lote.
    const nextSpec = { ...(modelSpec ?? spec), deferConfirmToBatch: false } as JobSpec
    await this.deps.repo.update(id, {
      spec: nextSpec,
      artifacts: next as Record<string, unknown>,
      status: 'queued',
      attempt: row.attempt + 1,
      error: null,
      finishedAt: null,
      progress: { step: null }
    })
    this.pump()
    return this.get(id)
  }

  /**
   * Nova tentativa de falas cancelada: volta ao resultado e aos artefatos de antes (o arquivo
   * publicado nunca foi tocado), com o que já foi pago somado em `lineRetry`. `false` = o job
   * não está numa nova tentativa.
   */
  private async restoreLineRetry(
    id: string,
    spent: NonNullable<Job['result']>['usage']
  ): Promise<boolean> {
    const row = await this.row(id)
    const patch = (row.artifacts as Artifacts | null)?.patch
    if (!patch) return false
    const progress: JobProgress = { step: null }
    await this.deps.repo.update(id, {
      status: patch.previous.status,
      step: null,
      progress,
      artifacts: patch.previous.artifacts as Record<string, unknown>,
      result: cancelledLineRetryResult(patch, spent),
      error: null,
      finishedAt: new Date(this.now())
    })
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, patch.previous.status, progress, { restored: true })
    return true
  }

  /** Revisão do preflight: troca o `memory` de um job em `awaiting-confirmation`. */
  async setMemory(id: string, memory: JobMemoryMode): Promise<Job> {
    const row = await this.reviewRow(id)
    return this.reestimate(id, this.memoryChange(row, memory))
  }

  /** Revisão do preflight: troca o modelo congelado de um job em `awaiting-confirmation`. */
  async setModel(id: string, model: string): Promise<Job> {
    const row = await this.reviewRow(id)
    return this.reestimate(id, this.modelChange(row, model))
  }

  private async reviewRow(id: string): Promise<JobRow> {
    const row = await this.row(id)
    if (row.status !== 'awaiting-confirmation' || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    return row
  }

  /**
   * Refaz só a estimativa com o novo spec: o job volta à fila e para de novo para confirmação
   * (`reestimate`). `null` = nada mudou.
   */
  private async reestimate(id: string, change: { spec: JobSpec } | null): Promise<Job> {
    if (!change) return this.get(id)
    const row = await this.row(id)
    const artifacts = withoutSteps(row.artifacts, ['preflight', 'translate'])
    artifacts.reestimate = true
    await this.deps.repo.update(id, {
      spec: change.spec,
      artifacts: artifacts as Record<string, unknown>,
      status: 'queued',
      result: null,
      progress: { step: null }
    })
    this.pump()
    return this.get(id)
  }

  /** Novo spec quando o modelo muda; `null` sem mudança. Só jobs que traduzem. */
  private modelChange(row: JobRow, model: string): { spec: JobSpec } | null {
    const spec = row.spec as JobSpec
    if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
      throw new AppError('INVALID_INPUT', `Job ${row.id} (${row.kind}) does not translate`)
    if (spec.preset.model === model) return null
    return { spec: { ...spec, preset: { ...spec.preset, model } } }
  }

  /** Novo spec quando `memory` muda; `null` sem mudança. Só jobs que traduzem. */
  private memoryChange(row: JobRow, memory: JobMemoryMode | undefined): { spec: JobSpec } | null {
    if (memory === undefined) return null
    const current = jobMemoryMode(row.spec)
    if (!current)
      throw new AppError('INVALID_INPUT', `Job ${row.id} (${row.kind}) does not translate`)
    if (current === memory) return null
    return { spec: { ...(row.spec as JobSpec & { memory?: JobMemoryMode }), memory } as JobSpec }
  }

  /**
   * Tira da Fila um job terminal sem perder o registro: apaga o workdir, troca os artefatos pelo que
   * o `JobDetail` ainda mostra (`archivedArtifacts`) e grava `archived_at`. A linha fica, então
   * custo, contadores e o lote continuam valendo. Arquivar de novo um job arquivado não faz nada.
   */
  async remove(id: string): Promise<void> {
    const row = await this.row(id)
    if (row.archivedAt) return
    if (!TERMINAL.has(row.status) || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    await rm(this.workDir(id), { recursive: true, force: true })
    await this.archive([row])
  }

  /**
   * Arquiva de uma vez os jobs concluídos/cancelados. Os diretórios que falharem ao apagar são
   * recolhidos pelo `collectWorkDirs` (job arquivado = workdir sobrando). Lê e grava em blocos
   * (`ARCHIVE_CHUNK`): os artefatos de um lote grande não vão todos para a memória.
   */
  async clearFinished(): Promise<string[]> {
    const ids = (await this.deps.repo.idsByStatus(FINISHED)).filter((id) => !this.running.has(id))
    const archived: string[] = []
    for (let i = 0; i < ids.length; i += ARCHIVE_CHUNK) {
      const rows = await this.deps.repo.rowsByIds(ids.slice(i, i + ARCHIVE_CHUNK))
      const done = await this.archive(rows)
      archived.push(...done)
      await Promise.allSettled(
        done.map((id) => rm(this.workDir(id), { recursive: true, force: true }))
      )
    }
    return archived
  }

  /** Uma transação: só arquiva quem ainda é terminal (ver `JobRepository.archiveMany`). */
  private archive(rows: readonly JobRow[]): Promise<string[]> {
    return this.deps.repo.archiveMany(
      rows.map((r) => ({
        id: r.id,
        artifacts: archivedArtifacts(r.spec, r.artifacts) as Record<string, unknown>
      })),
      [...TERMINAL]
    )
  }

  /** Jobs inseridos por fora (batch): começa a consumi-los. */
  kick(): void {
    if (!this.disposed) this.pump()
  }

  /** Há job executando (o prune do Job Memory é recusado). */
  isBusy(): boolean {
    return this.running.size > 0
  }

  /**
   * Arquivos de entrada (caminhos reais, como o spec congela) de todo job que ainda pode rodar,
   * retry incluído. Quem limpa um cache de entradas (`cache/opensubtitles`) não apaga estes.
   */
  async inputsInUse(): Promise<Set<string>> {
    const specs = await this.deps.repo.specsByStatus(MAY_RUN)
    return new Set(specs.flatMap(specInputPaths))
  }

  async isPresetInUse(presetId: string): Promise<boolean> {
    const active = await this.deps.repo.active()
    return active.some((r) => (r.spec as { preset?: { id: string } }).preset?.id === presetId)
  }

  /**
   * Shutdown: aborta tudo, espera até `timeoutMs` e marca o que sobrou como `interrupted`.
   * Ao retornar, o manager está selado (`sealed`): nada mais toca o banco.
   */
  async dispose(timeoutMs = 5000): Promise<void> {
    if (this.disposed) return this.disposing
    this.disposed = true
    this.disposing = this.shutdown(timeoutMs)
    return this.disposing
  }

  private disposing: Promise<void> = Promise.resolve()

  private async shutdown(timeoutMs: number): Promise<void> {
    let timedOut = false
    const deadline = new Promise<void>((resolve) =>
      setTimeout(() => {
        timedOut = true
        resolve()
      }, timeoutMs).unref()
    )
    for (const r of this.running.values()) r.controller.abort()
    // Um `fill()` em voo pode estar suspenso em I/O dentro de `start()`: `start()` reverifica
    // `disposed` antes do `runner.run()`, então o pump assenta sem iniciar nada novo. O que
    // passou da verificação antes do `disposed` entrou em `running` e é abortado abaixo.
    await Promise.race([this.pumping, deadline])
    for (const r of this.running.values()) r.controller.abort()
    await Promise.race([
      Promise.allSettled([...this.running.values()].map((r) => r.done)),
      deadline
    ])
    await Promise.race([Promise.allSettled([...this.excerpts]), deadline])
    if (timedOut) this.log.warn(`shutdown: ${this.running.size} job(s) did not stop in time`)
    // Daqui em diante callbacks tardios são ignorados; só este laço ainda escreve.
    this.sealed = true
    for (const id of this.running.keys()) {
      // Um job que terminou no limite do prazo já gravou seu estado final: não sobrescreve.
      const row = await this.deps.repo.get(id).catch(() => null)
      if (row?.status !== 'running') continue
      await this.deps.repo.update(id, { status: 'interrupted' }).catch(() => undefined)
    }
  }

  // ---------------------------------------------------------------------------

  /** Serializa os pumps: dois `create` simultâneos não podem iniciar o mesmo job. */
  private pump(): void {
    this.pumping = this.pumping
      .then(() => this.fill())
      .catch((err) => this.log.error('job queue pump failed', err))
  }

  private async fill(): Promise<void> {
    if (this.disposed) return
    const limit = await this.deps.concurrency()
    if (this.disposed || this.running.size >= limit) return
    // Esperas do aquecimento, uma passada por lote neste consumo (`warmup.ts`).
    const held = new Map<string, Promise<Set<string>>>()
    for (const row of await this.deps.repo.queued()) {
      if (this.disposed || this.running.size >= limit) break
      if (this.running.has(row.id)) continue
      // Esperando o 1º arquivo do grupo e sem nada a fazer antes da tradução: fica na fila. Sem o
      // preflight, roda até a tradução (a estimativa do lote precisa dele) e volta (`hold`).
      if (row.batchId && (row.artifacts as Artifacts | null)?.preflight) {
        const batchId = row.batchId
        if (!held.has(batchId))
          held.set(batchId, this.deps.repo.warmupRowsByBatch(batchId).then(heldForWarmup))
        if ((await held.get(batchId)!).has(row.id)) continue
      }
      await this.start(row)
    }
  }

  /** O job deve esperar o 1º arquivo do seu grupo de cache antes de traduzir (`warmup.ts`). */
  private async isHeld(id: string): Promise<boolean> {
    const row = await this.deps.repo.get(id)
    if (!row?.batchId) return false
    return heldForWarmup(await this.deps.repo.warmupRowsByBatch(row.batchId)).has(id)
  }

  /** Vagas que a tradução do job pode usar: mais de 1 só no 1º arquivo de um grupo com espera. */
  private async laneShare(id: string): Promise<number> {
    const row = await this.deps.repo.get(id)
    if (!row?.batchId) return 1
    const share = warmupLaneShare(
      row,
      await this.deps.repo.warmupRowsByBatch(row.batchId),
      await this.deps.concurrency()
    )
    if (share > 1)
      this.log.info(`warm-up: first file of its cache group, ${share} queue slots for translation`)
    return share
  }

  private async start(row: JobRow): Promise<void> {
    const id = row.id
    const controller = new AbortController()
    const throttle = createThrottle<JobProgressEvent>(PROGRESS_THROTTLE_MS, this.deps.emit)
    const workDir = this.workDir(id)
    await mkdir(workDir, { recursive: true })
    // `dispose()` pode ter chegado durante qualquer `await`: o job continua na fila.
    if (this.disposed) return
    await this.deps.repo.update(id, {
      status: 'running',
      step: null,
      startedAt: new Date(this.now()),
      error: null
    })
    if (this.disposed) {
      // Nunca rodou: volta à fila (o `dispose` espera o pump, então o banco ainda está aberto).
      if (!this.sealed)
        await this.deps.repo
          .update(id, { status: 'queued', startedAt: null })
          .catch(() => undefined)
      return
    }

    let progress: JobProgress = { step: null }
    let lastChunk = -1
    let translated = false
    const hooks: RunHooks = {
      signal: controller.signal,
      onStep: async (step) => {
        progress = { step }
        await this.persist(id, { step, progress }, { whileRunning: true })
      },
      onArtifacts: async (artifacts) => {
        await this.persist(
          id,
          { artifacts: artifacts as Record<string, unknown> },
          { whileRunning: true }
        )
        // Tradução gravada (cache incluído): libera os demais do grupo sem esperar gravação nem mux.
        if (row.batchId && artifacts.translate && !translated) {
          translated = true
          this.pump()
        }
      },
      holdBeforeTranslate: () => this.isHeld(id),
      laneShare: () => this.laneShare(id),
      onProgress: (p) => {
        progress = p
        if (this.sealed) return
        throttle.push({ id, status: 'running', progress: p })
        // Persistido por chunk de tradução (não a cada evento): o evento IPC é efêmero.
        const done = p.translation?.done ?? -1
        if (done !== lastChunk && p.translation) {
          lastChunk = done
          this.queueProgress(id, p)
        }
      }
    }

    // Tudo que o job logar (LLM, sidecars, stderr dos CLIs) carrega o id, sem passar logger adiante.
    const done = runWithJob(id, () =>
      this.deps.runner.run(
        { spec: row.spec as JobSpec, artifacts: row.artifacts as Artifacts, workDir },
        hooks
      )
    )
      // The callbacks are attached outside `runWithJob`: run them inside it too, so the outcome
      // lines (`job … failed`) are filed under the job like the rest of its log.
      .then(
        (outcome) =>
          runWithJob(id, () =>
            this.sealed
              ? this.lateOutcome(id, outcome.status)
              : outcome.status === 'awaiting-confirmation'
                ? this.pause(id, progress, outcome.result)
                : outcome.status === 'held'
                  ? this.hold(id)
                  : this.finish(id, outcome.status, progress, {
                      result: outcome.result,
                      keepWorkDir: keepsTranslation(row.kind, outcome.result)
                    })
          ),
        (err) =>
          runWithJob(id, () =>
            this.sealed
              ? this.lateOutcome(id, 'failed')
              : this.fail(id, err, progress, controller.signal.aborted)
          )
      )
      .catch((err) => this.log.error(`job ${id} bookkeeping failed`, err))
      .finally(() => {
        throttle.cancel()
        this.progressSlots.delete(id)
        this.running.delete(id)
        this.pump()
      })
    this.running.set(id, { controller, done, throttle })
  }

  /** Parado antes da tradução: não terminal, sem `finishedAt`, mantém o diretório de trabalho. */
  private async pause(id: string, progress: JobProgress, result: Job['result']): Promise<void> {
    const p: JobProgress = { ...progress, step: 'preflight' }
    if (
      !(await this.persist(id, {
        status: 'awaiting-confirmation',
        step: 'preflight',
        progress: p,
        result
      }))
    )
      return
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, 'awaiting-confirmation', p)
  }

  /** Aquecimento: volta à fila com as etapas anteriores salvas; o `fill` só o pega liberado. */
  private async hold(id: string): Promise<void> {
    const progress: JobProgress = { step: null }
    if (!(await this.persist(id, { status: 'queued', step: null, progress, startedAt: null })))
      return
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, 'queued', progress)
  }

  private async fail(
    id: string,
    err: unknown,
    progress: JobProgress,
    aborted: boolean
  ): Promise<void> {
    const failure = err instanceof StepFailure ? err : null
    const cause = failure ? failure.cause : err
    const partial = failure?.partial ?? null
    const patch = ((await this.deps.repo.get(id))?.artifacts as Artifacts | null)?.patch
    if (this.sealed) return this.lateOutcome(id, 'failed')
    if (aborted || isCancellation(cause)) {
      // Nova tentativa de falas cancelada pelo usuário: o job volta a como estava.
      if (patch && !this.disposed && (await this.restoreLineRetry(id, partial?.usage))) return
      // No shutdown o job foi interrompido, não cancelado pelo usuário: fica retomável.
      const status: JobStatus = this.disposed ? 'interrupted' : 'cancelled'
      await this.finish(id, status, progress, {
        // Nova tentativa interrompida: o arquivo de antes não mudou, nem o resultado que o mostra.
        result: patch ? cancelledLineRetryResult(patch, partial?.usage) : partial,
        step: failure?.step ?? null,
        keepWorkDir: status === 'interrupted' || !!patch
      })
      return
    }
    const error =
      cause instanceof AppError
        ? { code: cause.code, message: cause.message }
        : { code: 'INTERNAL', message: cause instanceof Error ? cause.message : String(cause) }
    if (!(cause instanceof AppError)) this.log.error(`job ${id} failed unexpectedly`, cause)
    else this.log.warn(`job ${id} failed: ${error.code} ${error.message}`)
    await this.finish(id, 'failed', progress, {
      // Nova tentativa que falhou: as saídas de antes continuam lá (o `jobs:retry` retoma).
      result: patch ? cancelledLineRetryResult(patch, partial?.usage) : partial,
      error,
      step: failure?.step ?? null,
      keepWorkDir: true
    })
  }

  private async finish(
    id: string,
    status: JobStatus,
    progress: JobProgress,
    extra: {
      result?: Job['result']
      error?: Job['error']
      step?: Job['step']
      keepWorkDir?: boolean
    }
  ): Promise<void> {
    // Uma espera (limite/backoff) não sobrevive ao fim do job.
    const finalProgress: JobProgress = { ...progress, step: extra.step ?? null }
    delete finalProgress.waiting
    // Limpa antes de publicar o estado terminal: quem vê `completed` não vê o workdir.
    if (!extra.keepWorkDir) await rm(this.workDir(id), { recursive: true, force: true })
    const written = await this.persist(id, {
      status,
      step: extra.step ?? null,
      progress: finalProgress,
      result: extra.result ?? null,
      error: extra.error ?? null,
      finishedAt: new Date(this.now())
    })
    if (!written) return
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, status, finalProgress)
    this.trackExcerpt(this.attachLogExcerpt(id))
  }

  private readonly excerpts = new Set<Promise<void>>()

  private trackExcerpt(p: Promise<void>): void {
    this.excerpts.add(p)
    void p.then(() => this.excerpts.delete(p))
  }

  /**
   * Guarda no resultado o resumo de avisos/erros do log. Roda depois de publicar o estado
   * terminal e nunca lança: o job já terminou, o resumo é um extra. Só escreve se o job
   * continua terminal (um retry no meio descarta o resumo velho).
   */
  private async attachLogExcerpt(id: string): Promise<void> {
    const collect = this.deps.logExcerpt
    if (!collect) return
    try {
      const excerpt = await collect(id)
      await this.enqueueWrite(id, async () => {
        if (this.sealed) return
        const row = await this.deps.repo.get(id)
        if (!row || !TERMINAL.has(row.status)) return
        const base = row.result ?? { outputs: [], warnings: [] }
        await this.deps.repo.update(id, { result: { ...base, logExcerpt: excerpt } })
      })
    } catch (err) {
      this.log.warn(`job ${id}: could not store the log summary: ${String(err)}`)
    }
  }

  /** Quando o job foi criado (o log dele não começa antes); `null` = não existe. */
  async createdAt(id: string): Promise<Date | null> {
    return (await this.deps.repo.get(id))?.createdAt ?? null
  }

  /**
   * Escrita de estado de um job em execução. Entra na fila de escritas do job (ordem estrita,
   * depois de qualquer progresso pendente). Depois do shutdown selado não escreve (o banco está
   * fechando ou fechado) e devolve `false` para o chamador não publicar o estado.
   * `whileRunning`: o UPDATE só vale enquanto o job estiver `running` (escritas que não mudam o
   * status). As transições de status (`pause`, `hold`, `finish`) escrevem sem a guarda.
   */
  private async persist(
    id: string,
    patch: Parameters<JobRepository['update']>[1],
    opts: { whileRunning?: boolean } = {}
  ): Promise<boolean> {
    if (this.sealed) return false
    return this.enqueueWrite(id, async () => {
      // O shutdown pode selar enquanto a escrita esperava a vez.
      if (this.sealed) return false
      if (opts.whileRunning) await this.deps.repo.updateWhileRunning(id, patch)
      else await this.deps.repo.update(id, patch)
      return true
    })
  }

  /**
   * Progresso por chunk de tradução, sem esperar. Coalescido: enquanto uma escrita está na fila, os
   * snapshots seguintes só trocam o conteúdo dela. Guardado por `status = 'running'`.
   */
  private queueProgress(id: string, progress: JobProgress): void {
    const queued = this.progressSlots.has(id)
    this.progressSlots.set(id, progress)
    if (queued) return
    void this.enqueueWrite(id, async () => {
      const latest = this.progressSlots.get(id)
      this.progressSlots.delete(id)
      if (!latest || this.sealed) return
      await this.deps.repo.updateWhileRunning(id, { progress: latest })
    }).catch(() => undefined)
  }

  /** Executa `write` depois de tudo que já está na fila do job; um erro não trava a fila. */
  private enqueueWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
    const run = (this.writeTails.get(id) ?? Promise.resolve()).then(write)
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    this.writeTails.set(id, tail)
    void tail.then(() => {
      if (this.writeTails.get(id) === tail) this.writeTails.delete(id)
    })
    return run
  }

  /** Desfecho que chegou depois do shutdown selado: só registra; o boot seguinte trata o job. */
  private lateOutcome(id: string, status: string): void {
    this.log.info(`job ${id} settled (${status}) after shutdown; state left for next boot`)
  }

  private emitNow(
    id: string,
    status: JobStatus,
    progress: JobProgress,
    extra?: { restored?: true }
  ): void {
    this.deps.emit({ id, status, progress, ...(extra?.restored ? { restored: true } : {}) })
  }

  private async row(id: string): Promise<JobRow> {
    const row = await this.deps.repo.get(id)
    if (!row) throw new AppError('JOB_NOT_FOUND', `Job ${id} not found`)
    return row
  }

  private workDir(id: string): string {
    return join(this.deps.workRoot, id)
  }

  private async deleteOrphanBatches(): Promise<void> {
    const removed = (await this.deps.batches?.deleteOrphans()) ?? []
    if (removed.length) this.log.info(`removed ${removed.length} batch(es) with no jobs left`)
  }

  /** Remove diretórios sem job e de jobs terminais há mais de 7 dias. */
  private async collectWorkDirs(): Promise<void> {
    const entries = await readdir(this.deps.workRoot, { withFileTypes: true })
    const cutoff = this.now() - WORKDIR_RETENTION_MS
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const row = await this.deps.repo.get(e.name)
      const stale =
        !row ||
        row.archivedAt !== null ||
        (TERMINAL.has(row.status) && row.finishedAt && row.finishedAt.getTime() < cutoff)
      if (stale) await rm(join(this.deps.workRoot, e.name), { recursive: true, force: true })
    }
  }
}

const exists = (path: string | undefined): Promise<boolean> =>
  path
    ? access(path).then(
        () => true,
        () => false
      )
    : Promise.resolve(false)
