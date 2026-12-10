import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import { z } from 'zod'
import type {
  Batch,
  BatchCreateRequest,
  BatchGroup,
  BatchMuxPlan,
  BatchMuxPlanRequest,
  BatchPlan,
  BatchPlanRequest,
  Job,
  JobCreateRequest,
  JobStatus
} from '../../shared/ipc-contract'
import type { BatchRepository, BatchRow } from '../database/repositories/batch.repository'
import { AppError } from '../errors'
import { cleanupSchema } from '../jobs/cleanup-schema'
import type { AwaitingPreflight, JobManager } from '../jobs/job-manager'
import {
  jobMemoryModeSchema,
  resolveJobSpec,
  type JobSpec,
  type MediaLookupSource,
  type PresetSource
} from '../jobs/job-spec'
import { MAX_USER_NOTES } from '../presets/preset.schema'
import type { MkvToolnix } from '../media/mkvtoolnix-service'
import {
  MAX_SUBTITLE_BYTES,
  MEDIA_EXTENSIONS,
  SUBTITLE_EXTENSIONS,
  validateInputFile
} from '../media/path-guard'
import { planBatch, planMuxBatch } from './batch-planner'
import { batchPreflight, type BatchEstimateItem } from './batch-preflight'
import { mapPool } from './pool'

/** Resolução dos itens (validação de caminho + lookup do TMDB por episódio) em paralelo. */
const RESOLVE_CONCURRENCY = 4

const TERMINAL: ReadonlySet<JobStatus> = new Set([
  'completed',
  'completed-with-warnings',
  'failed',
  'cancelled',
  'interrupted'
])
/** O que "Tentar de novo os que falharam" pega: o que a UI conta como falha. */
const RETRY_FAILED: ReadonlySet<JobStatus> = new Set(['failed', 'interrupted'])
const MAX_ITEMS = 2000

const path = z.string().min(1).max(4096)
const kind = z.enum(['extract', 'translate', 'pipeline', 'mux'])

export const BatchPlanRequestSchema = z.object({
  kind,
  source: z.discriminatedUnion('type', [
    z.object({ type: z.literal('folder'), path, recursive: z.boolean().optional() }),
    z.object({ type: z.literal('files'), paths: z.array(path).min(1).max(MAX_ITEMS) })
  ]),
  targetLang: z.string().min(1).max(64).optional()
})

const episodeNumber = z.number().int().min(0).max(9999)
const optionalText = (max: number): z.ZodOptional<z.ZodString> =>
  z.string().trim().min(1).max(max).optional()

const BatchGroupSchema = z.object({
  name: optionalText(120),
  media: z
    .object({
      provider: z.literal('tmdb'),
      id: z.number().int().positive(),
      kind: z.enum(['movie', 'series'])
    })
    .optional(),
  presetId: optionalText(64),
  model: optionalText(200),
  targetLang: optionalText(64),
  notes: z.string().max(MAX_USER_NOTES).optional()
}) satisfies z.ZodType<BatchGroup>

const MuxCreateItemSchema = z.object({
  video: path,
  subtitles: z
    .array(
      z.object({
        path,
        language: z.string().min(1).max(64),
        name: optionalText(200),
        default: z.boolean().optional()
      })
    )
    .min(1)
    .max(32)
})

export const BatchCreateRequestSchema = z
  .object({
    kind,
    name: z.string().trim().min(1).max(120).optional(),
    root: path.nullable(),
    items: z
      .array(
        z.union([
          MuxCreateItemSchema,
          z.object({
            path,
            trackIds: z.array(z.number().int().min(0).max(10_000)).max(64).optional(),
            subtitle: z.object({ path, language: optionalText(64) }).optional(),
            group: z.number().int().min(0).max(MAX_ITEMS).optional(),
            season: episodeNumber.optional(),
            episode: episodeNumber.optional()
          })
        ])
      )
      .min(1)
      .max(MAX_ITEMS),
    groups: z.array(BatchGroupSchema).max(MAX_ITEMS).optional(),
    presetId: z.string().min(1).max(64).optional(),
    model: optionalText(200),
    notes: z.string().max(MAX_USER_NOTES).optional(),
    targetLang: z.string().min(1).max(64).optional(),
    sourceLang: z.string().min(1).max(64).optional(),
    options: z
      .object({
        setDefault: z.boolean().optional(),
        keepOriginalSubtitles: z.boolean().optional(),
        outputMode: z.enum(['mux', 'subtitle', 'both']).optional(),
        alsoWriteSubtitle: z.boolean().optional(),
        includeSourceSubtitle: z.boolean().optional(),
        extractNaming: z.enum(['player', 'track']).optional()
      })
      .optional(),
    confirmBeforeTranslate: z.boolean().optional(),
    memory: jobMemoryModeSchema.optional(),
    cleanup: cleanupSchema.optional()
  })
  .superRefine((req, ctx) => {
    if (req.groups && (req.kind === 'extract' || req.kind === 'mux'))
      ctx.addIssue({
        code: 'custom',
        path: ['groups'],
        message: `${req.kind} batches have no groups`
      })
    req.items.forEach((item, i) => {
      if (isMuxItem(item) !== (req.kind === 'mux'))
        ctx.addIssue({
          code: 'custom',
          path: ['items', i],
          message: `item ${i}: ${req.kind === 'mux' ? 'expected video + subtitles' : 'expected path'}`
        })
      if (!isMuxItem(item) && item.subtitle) {
        if (req.kind !== 'pipeline')
          ctx.addIssue({
            code: 'custom',
            path: ['items', i, 'subtitle'],
            message: `item ${i}: a subtitle file only applies to pipeline batches`
          })
        else if (item.trackIds?.length)
          ctx.addIssue({
            code: 'custom',
            path: ['items', i, 'subtitle'],
            message: `item ${i}: choose a track or a subtitle file, not both`
          })
      }
      if (!isMuxItem(item) && item.group !== undefined && item.group >= (req.groups?.length ?? 0))
        ctx.addIssue({
          code: 'custom',
          path: ['items', i, 'group'],
          message: `item ${i}: unknown group`
        })
    })
  }) satisfies z.ZodType<BatchCreateRequest>

type ParsedCreate = z.output<typeof BatchCreateRequestSchema>
type ParsedItem = ParsedCreate['items'][number]
type ParsedPathItem = Exclude<ParsedItem, { video: string }>

const isMuxItem = (item: ParsedItem): item is Extract<ParsedItem, { video: string }> =>
  'video' in item

/** Confinamento de caminho do transporte (servidor): vale para a pasta que o plano lista. */
export interface PlanOptions {
  readonly confine?: (path: string) => Promise<string>
}

export interface BatchServiceDeps {
  readonly batches: BatchRepository
  readonly jobs: JobManager
  readonly mkv: Pick<MkvToolnix, 'probe'>
  readonly presets: PresetSource
  /** TMDB por obra (mesma fonte dos jobs avulsos); sem ela os jobs vão sem contexto de mídia. */
  readonly media?: MediaLookupSource
  readonly preferredSourceLangs: () => Promise<string[]>
  /** `preflight.autoConfirmBelowUsd`: aplicado ao custo total do lote. Sem ele, o usuário sempre confirma. */
  readonly autoConfirmBelowUsd?: () => Promise<number> | number
  readonly newId?: () => string
}

/**
 * Modo batch: plano (varredura + probe + seleção automática) e criação atômica de um grupo de
 * jobs independentes. O batch não executa nada; o estado é agregado dos jobs.
 */
export class BatchService {
  private readonly newId: () => string
  /** Lotes cujo custo total já foi decidido (automático ou entregue ao usuário): decide uma vez. */
  private readonly decided = new Set<string>()
  /** Cauda da fila de `settleTotal` por lote: dois jobs pausando juntos decidem em série. */
  private readonly settling = new Map<string, Promise<void>>()
  constructor(private readonly deps: BatchServiceDeps) {
    this.newId = deps.newId ?? randomUUID
  }

  plan(raw: BatchMuxPlanRequest, opts?: PlanOptions): Promise<BatchMuxPlan>
  plan(raw: BatchPlanRequest, opts?: PlanOptions): Promise<BatchPlan>
  plan(
    raw: BatchPlanRequest | BatchMuxPlanRequest,
    opts?: PlanOptions
  ): Promise<BatchPlan | BatchMuxPlan>
  async plan(
    raw: BatchPlanRequest | BatchMuxPlanRequest,
    opts: PlanOptions = {}
  ): Promise<BatchPlan | BatchMuxPlan> {
    const req = parse(BatchPlanRequestSchema, raw)
    return req.kind === 'mux'
      ? planMuxBatch({ kind: req.kind, source: req.source })
      : planBatch(
          { kind: req.kind, source: req.source, targetLang: req.targetLang },
          this.deps,
          opts
        )
  }

  async create(raw: BatchCreateRequest): Promise<Batch> {
    const req = parse(BatchCreateRequestSchema, raw)

    const realRoot = req.root ? await directory(req.root) : null
    const exts = req.kind === 'translate' ? SUBTITLE_EXTENSIONS : MEDIA_EXTENSIONS
    const videos = new Set<string>()
    if (req.kind === 'mux')
      req.items.forEach((item, i) => {
        const video = isMuxItem(item) ? item.video : ''
        if (videos.has(video))
          throw new AppError('INVALID_INPUT', `item ${i}: video already in the batch`)
        videos.add(video)
      })

    // Tudo é resolvido e validado ANTES de inserir: um item ruim recusa o batch inteiro (o
    // erro reportado é o do primeiro item, em ordem, independente do paralelismo).
    const resolved = await mapPool(req.items, RESOLVE_CONCURRENCY, async (item, i) => {
      try {
        return { spec: await this.resolveItem(req, item, i, exts) }
      } catch (err) {
        return { err }
      }
    })
    const failed = resolved.find((r) => 'err' in r)
    if (failed && 'err' in failed) throw failed.err
    const specs = resolved.map((r) => (r as { spec: JobSpec }).spec)

    const id = this.newId()
    const name = req.name ?? (realRoot ? basename(realRoot) : '')
    await this.deps.batches.insertWithJobs(
      {
        id,
        name,
        kind: req.kind,
        root: realRoot,
        options: {
          presetId: req.presetId,
          model: req.model,
          notes: req.notes,
          targetLang: req.targetLang,
          sourceLang: req.sourceLang,
          groups: req.groups,
          options: req.options,
          confirmBeforeTranslate: req.confirmBeforeTranslate,
          ...(req.memory ? { memory: req.memory } : {}),
          ...(req.cleanup ? { cleanup: req.cleanup } : {})
        }
      },
      specs.map((spec) => ({ id: randomUUID(), kind: spec.kind, spec, status: 'queued' as const }))
    )
    this.deps.jobs.kick()
    return this.get(id)
  }

  /** Três queries no total: os lotes, as contagens agregadas e a projeção das estimativas. */
  async list(): Promise<Batch[]> {
    const rows = await this.deps.batches.list()
    const ids = rows.map((r) => r.id)
    const [counts, preflights] = await Promise.all([
      this.deps.batches.countsMany(ids),
      this.deps.jobs.awaitingPreflights(ids)
    ])
    const byBatch = new Map<string, AwaitingPreflight[]>()
    for (const p of preflights) byBatch.set(p.batchId, [...(byBatch.get(p.batchId) ?? []), p])
    return rows.map((r) => toDto(r, counts.get(r.id) ?? {}, byBatch.get(r.id) ?? []))
  }

  async get(id: string): Promise<Batch> {
    const row = await this.deps.batches.get(id)
    if (!row) throw new AppError('BATCH_NOT_FOUND', `Batch ${id} not found`)
    const counts = await this.deps.batches.counts(id)
    // Sem nenhum job na Fila (todos arquivados): para quem usa a Fila, o lote já foi removido.
    if (Object.keys(counts).length === 0)
      throw new AppError('BATCH_NOT_FOUND', `Batch ${id} not found`)
    const preflights = counts['awaiting-confirmation']
      ? await this.deps.jobs.awaitingPreflights([id])
      : []
    return toDto(row, counts, preflights)
  }

  async jobs(id: string): Promise<Job[]> {
    await this.get(id)
    return this.jobsOf(id)
  }

  /**
   * Todos os jobs do lote, sem validar a existência. Direto pelo `batch_id` (sem o teto global de
   * `jobs:list`): um lote grande ou antigo não perde jobs.
   */
  private jobsOf(id: string): Promise<Job[]> {
    return this.deps.jobs.listByBatch(id)
  }

  /** Enfileirados primeiro (para a fila não puxar o próximo do batch), depois os que rodam. */
  async cancel(id: string): Promise<Batch> {
    await this.get(id)
    const jobs = await this.jobsOf(id)
    for (const status of ['queued', 'awaiting-confirmation', 'running'] as const)
      for (const j of jobs.filter((x) => x.status === status))
        await this.deps.jobs.cancel(j.id).catch((err: unknown) => {
          if (!(err instanceof AppError && err.code === 'JOB_INVALID_STATE')) throw err
        })
    return this.get(id)
  }

  /** Confirma todos os jobs do batch que aguardam a estimativa. */
  async confirm(id: string): Promise<Batch> {
    const waiting = (await this.jobs(id)).filter((j) => j.status === 'awaiting-confirmation')
    await this.deps.jobs.confirmMany(waiting.map((j) => j.id))
    return this.get(id)
  }

  /**
   * Põe de volta na fila só os jobs do lote que falharam ou foram interrompidos, no mesmo lote e
   * com o mesmo spec (cada um retoma da etapa que parou, como `jobs:retry`). Concluídos e
   * cancelados ficam como estão. A decisão do total já foi tomada: quem parar na confirmação
   * espera o usuário. Sem nenhum para tentar de novo, devolve o lote como está.
   */
  async retryFailed(id: string): Promise<Batch> {
    const failed = (await this.jobs(id)).filter((j) => RETRY_FAILED.has(j.status))
    if (failed.length) await this.deps.jobs.retryMany(failed.map((j) => j.id))
    return this.get(id)
  }

  /**
   * Chamado quando um job do lote para na confirmação. Quando todos os arquivos já têm estimativa,
   * aplica o limite das Configurações ao custo total: abaixo dele (ou custo zero) o lote segue
   * sozinho; senão fica para o usuário confirmar uma vez. Decide uma vez por lote: uma nova
   * estimativa pedida pelo usuário não é confirmada por ele. Chamadas do mesmo lote rodam em
   * série, e a decisão fica em `batches.options.totalDecided` (vale após reiniciar o app).
   */
  async settleTotal(jobId: string): Promise<void> {
    const limit = this.deps.autoConfirmBelowUsd
    if (!limit) return
    const batchId = (await this.deps.jobs.get(jobId)).batchId
    if (!batchId || this.decided.has(batchId)) return
    // Serializa por lote: o teste "todos aguardando" e a marcação da decisão não podem intercalar.
    const run = (this.settling.get(batchId) ?? Promise.resolve()).then(() =>
      this.settle(batchId, limit)
    )
    const tail = run.catch(() => undefined)
    this.settling.set(batchId, tail)
    void tail.then(() => {
      if (this.settling.get(batchId) === tail) this.settling.delete(batchId)
    })
    return run
  }

  private async settle(batchId: string, limit: () => Promise<number> | number): Promise<void> {
    if (this.decided.has(batchId)) return
    const row = await this.deps.batches.get(batchId)
    if (!row) return
    // Decidido numa execução anterior do app: reestimativas não confirmam sozinhas.
    if (row.options.totalDecided === true) {
      this.decided.add(batchId)
      return
    }
    const live = (await this.jobsOf(batchId)).filter((j) => !TERMINAL.has(j.status))
    const waiting = live.filter((j) => j.status === 'awaiting-confirmation')
    // Ainda há arquivo na fila ou sendo estimado: o total ainda não existe.
    if (!waiting.length || waiting.length !== live.length) return
    this.decided.add(batchId)
    // Persistida antes de confirmar: uma falha depois disso deixa a confirmação para o usuário,
    // nunca confirma duas vezes.
    if (!(await this.deps.batches.claimTotalDecision(batchId))) return
    const estimates = waiting.map((j) => j.result?.preflight)
    // Cota free curta: o usuário precisa ver o aviso, mesmo com custo zero.
    if (estimates.some((e) => !e || e.freeQuota?.enough === false)) return
    const cost = (await this.preflightTotals(batchId))?.cost ?? null
    const threshold = await limit()
    if (!cost || !(cost.high < threshold || cost.high === 0)) return
    await this.deps.jobs.confirmMany(waiting.map((j) => j.id))
  }

  /**
   * Só quando todos os jobs terminaram: tira os jobs da Fila (arquivados, sem os diretórios). O lote
   * some da listagem e fica no banco enquanto algum job arquivado apontar para ele.
   */
  async remove(id: string): Promise<void> {
    const b = await this.get(id)
    if (b.state === 'active')
      throw new AppError('JOB_INVALID_STATE', `Batch ${id} still has active jobs`)
    for (const j of await this.deps.batches.jobIds(id)) await this.deps.jobs.remove(j)
  }

  private async resolveItem(
    req: ParsedCreate,
    item: ParsedItem,
    i: number,
    exts: readonly string[]
  ): Promise<JobSpec> {
    const src = await validateInputFile(isMuxItem(item) ? item.video : item.path, exts).catch(
      (err: AppError) => {
        throw new AppError('INVALID_INPUT', `item ${i}: ${err.message}`)
      }
    )
    if (!isMuxItem(item) && item.subtitle)
      await assertSubtitleBesideVideo(item.subtitle.path, item.path, i)
    return resolveJobSpec(
      this.jobRequest(req, item, src.path, i),
      this.deps.presets,
      this.deps.media
    ).catch((err: unknown) => {
      if (err instanceof AppError && (err.code === 'INVALID_INPUT' || err.code === 'INVALID_PATH'))
        throw new AppError('INVALID_INPUT', `item ${i}: ${err.message}`)
      throw err
    })
  }

  /** Padrões do batch, substituídos pelos da obra do item; a mídia vem só da obra. */
  private translation(
    req: ParsedCreate,
    item: ParsedPathItem
  ): Omit<Extract<JobCreateRequest, { kind: 'translate' }>, 'kind' | 'source'> {
    const g = item.group === undefined ? undefined : req.groups?.[item.group]
    return {
      presetId: g?.presetId ?? req.presetId,
      model: g?.model ?? req.model,
      notes: g?.notes ?? req.notes,
      targetLang: g?.targetLang ?? req.targetLang,
      sourceLang: req.sourceLang,
      ...(g?.media
        ? {
            media: {
              ref: g.media,
              ...(item.season !== undefined ? { season: item.season } : {}),
              ...(item.episode !== undefined ? { episode: item.episode } : {})
            }
          }
        : {}),
      confirmBeforeTranslate: req.confirmBeforeTranslate,
      // Com confirmação, o limite das Configurações vale para o total do lote, não por arquivo.
      ...(req.confirmBeforeTranslate !== false ? { deferConfirmToBatch: true } : {}),
      ...(req.memory ? { memory: req.memory } : {}),
      ...(req.cleanup ? { cleanup: req.cleanup } : {})
    }
  }

  private jobRequest(
    req: ParsedCreate,
    item: ParsedItem,
    source: string,
    index: number
  ): JobCreateRequest {
    const common = { source }
    if (isMuxItem(item))
      return {
        kind: 'mux',
        ...common,
        subtitles: item.subtitles,
        options: {
          setDefault: req.options?.setDefault,
          keepOriginalSubtitles: req.options?.keepOriginalSubtitles
        }
      }
    switch (req.kind) {
      case 'mux':
        throw new AppError('INVALID_INPUT', `item ${index}: expected video + subtitles`)
      case 'extract':
        return {
          kind: 'extract',
          ...common,
          trackIds: item.trackIds ?? [],
          options: { naming: req.options?.extractNaming }
        }
      case 'translate':
        return {
          kind: 'translate',
          ...common,
          ...this.translation(req, item)
        }
      case 'pipeline': {
        const [trackId] = item.trackIds ?? []
        if (trackId === undefined && !item.subtitle)
          throw new AppError('INVALID_INPUT', `item ${index}: a track must be selected`)
        return {
          kind: 'pipeline',
          ...common,
          // Exactly one origin: the schema refused a subtitle together with tracks.
          ...(item.subtitle
            ? {
                subtitle: {
                  path: item.subtitle.path,
                  ...(item.subtitle.language ? { language: item.subtitle.language } : {})
                }
              }
            : { trackId }),
          ...this.translation(req, item),
          options: {
            setDefault: req.options?.setDefault,
            keepOriginalSubtitles: req.options?.keepOriginalSubtitles,
            outputMode: req.options?.outputMode,
            alsoWriteSubtitle: req.options?.alsoWriteSubtitle,
            ...(item.subtitle ? { includeSourceSubtitle: req.options?.includeSourceSubtitle } : {})
          }
        }
      }
    }
  }

  /** Total do lote a partir da projeção leve (uma query, sem ler artefato por job). */
  private async preflightTotals(id: string): Promise<Batch['preflight']> {
    return preflightOf(await this.deps.jobs.awaitingPreflights([id]))
  }
}

/** Total dos jobs que aguardam confirmação, cada fala repetida entre arquivos contada uma vez. */
function preflightOf(waiting: readonly AwaitingPreflight[]): NonNullable<Batch['preflight']> {
  const items: BatchEstimateItem[] = waiting.flatMap(({ estimate, repeats }) =>
    estimate ? [{ estimate, ...(repeats ? { repeats } : {}) }] : []
  )
  return { awaiting: waiting.length, ...batchPreflight(items) }
}

function toDto(
  r: BatchRow,
  counts: Partial<Record<JobStatus, number>>,
  waiting: readonly AwaitingPreflight[]
): Batch {
  const total = Object.values(counts).reduce((n, c) => n + (c ?? 0), 0)
  const active = Object.entries(counts).some(([s, c]) => c && !TERMINAL.has(s as JobStatus))
  const preflight = counts['awaiting-confirmation'] ? preflightOf(waiting) : undefined
  return {
    ...(preflight ? { preflight } : {}),
    id: r.id,
    name: r.name || null,
    kind: r.kind,
    root: r.root,
    createdAt: r.createdAt.toISOString(),
    total,
    counts,
    state: active ? 'active' : 'finished',
    ...worksOf(r.options)
  }
}

/** Rótulos das obras com mídia do TMDB, sem repetir (`groups` congelado nas opções do batch). */
function worksOf(options: Record<string, unknown>): { works?: string[] } {
  const groups = Array.isArray(options.groups) ? (options.groups as BatchGroup[]) : []
  const works = [
    ...new Set(groups.flatMap((g) => (g?.media && g.name?.trim() ? [g.name.trim()] : [])))
  ]
  return works.length ? { works } : {}
}

/**
 * A loose subtitle of a batch item is one of the files listed next to its video
 * (`media:probe`): same folder, compared after resolving the folders so a symlinked share does
 * not matter. The file itself may be a link; the transport (`path-policy`) confines it to the
 * media roots on the server. Extension, size and readability: `validateInputFile`, as in `jobs:create`.
 */
async function assertSubtitleBesideVideo(
  subtitle: string,
  video: string,
  index: number
): Promise<void> {
  const refuse = (reason: string): AppError =>
    new AppError('INVALID_INPUT', `item ${index}: subtitle: ${reason}`)
  if (!isAbsolute(subtitle)) throw refuse('relative')
  const [subDir, videoDir] = await Promise.all([
    realpath(dirname(subtitle)).catch(() => null),
    realpath(dirname(video)).catch(() => null)
  ])
  if (subDir === null) throw refuse('not-found')
  if (subDir !== videoDir) throw refuse('outside-video-folder')
  await validateInputFile(subtitle, SUBTITLE_EXTENSIONS, MAX_SUBTITLE_BYTES).catch(
    (err: AppError) => {
      throw refuse(err.message)
    }
  )
}

function parse<T extends z.ZodType>(schema: T, raw: unknown): z.output<T> {
  const r = schema.safeParse(raw)
  if (!r.success) throw new AppError('INVALID_INPUT', r.error.message)
  return r.data
}

async function directory(p: string): Promise<string> {
  if (!isAbsolute(p)) throw new AppError('INVALID_PATH', 'relative')
  const real = await realpath(p).catch(() => {
    throw new AppError('INVALID_PATH', 'not-found')
  })
  if (!(await stat(real)).isDirectory()) throw new AppError('INVALID_PATH', 'not-a-directory')
  return real
}
