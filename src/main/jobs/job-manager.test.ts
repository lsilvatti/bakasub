import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { eq, inArray } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { jobs } from '../database/schema'
import type {
  JobCreateRequest,
  JobProgressEvent,
  JobStatus,
  PreflightEstimate
} from '../../shared/ipc-contract'
import { testPresetSource } from '../presets/test-presets'
import { JobRepository, type NewJob } from '../database/repositories/job.repository'
import { openTestDatabase } from '../database/test-db'
import { AppError } from '../errors'
import { fileArtifact, type Artifacts } from './artifacts'
import { currentJobId } from '../logging/job-context'
import { JobManager, type JobManagerDeps } from './job-manager'
import { StepFailure, type RunHooks, type RunOutcome } from './job-runner'
import { resolveJobSpec, type JobSpec } from './job-spec'
import { BatchRepository } from '../database/repositories/batch.repository'

interface Pending {
  id: string
  input: { spec: JobSpec; artifacts: Artifacts; workDir: string }
  hooks: RunHooks
  resolve(o: RunOutcome): void
  reject(e: unknown): void
  /** Job id visible to logging while the runner runs. */
  logJobId: string | undefined
}

let t: Awaited<ReturnType<typeof openTestDatabase>>
let root: string
let workRoot: string
let pending: Pending[]
let events: JobProgressEvent[]
let concurrency: number
/** Every line the manager logs, with the job id logging would file it under. */
let logged: { msg: string; jobId: string | undefined }[]
let repo: JobRepository
let manager: JobManager
let ids: number

/** Espera a fila assentar: sem timers fixos (flaky sob carga). */
async function tick(): Promise<void> {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r))
  await new Promise((r) => setTimeout(r, 20))
}
async function until(cond: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(async () => {
  t = await openTestDatabase()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-mgr-')))
  workRoot = join(root, 'jobs')
  writeFileSync(join(root, 'a.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n')
  pending = []
  events = []
  logged = []
  concurrency = 2
  ids = 0
  repo = new JobRepository(t.db)
  manager = new JobManager({
    repo,
    batches: new BatchRepository(t.db),
    runner: {
      run: (input, hooks) =>
        new Promise<RunOutcome>((resolve, reject) => {
          const id = basename(input.workDir)
          pending.push({ id, input, hooks, resolve, reject, logJobId: currentJobId() })
          hooks.signal.addEventListener('abort', () =>
            reject(
              new StepFailure('translate', new AppError('CANCELLED', 'x'), {
                outputs: [],
                warnings: []
              })
            )
          )
        })
    },
    presets: testPresetSource(),
    workRoot,
    concurrency: async () => concurrency,
    emit: (e) => events.push(e),
    newId: () => `job-${++ids}`,
    log: Object.fromEntries(
      (['info', 'warn', 'error'] as const).map((level) => [
        level,
        (msg: unknown) => logged.push({ msg: String(msg), jobId: currentJobId() })
      ])
    ) as unknown as JobManagerDeps['log']
  })
  await manager.init()
})
afterEach(async () => {
  await manager.dispose(100)
  t.close()
})

const req = (): JobCreateRequest => ({
  kind: 'translate',
  source: join(root, 'a.srt'),
  presetId: 'p-test'
})
const done = (p: Pending, status: RunOutcome['status'] = 'completed'): void =>
  p.resolve({ status, result: { outputs: ['/out/a.pt-BR.srt'], warnings: [] } })

describe('JobManager', () => {
  it('create enfileira, executa e conclui; diretório de trabalho é removido no sucesso', async () => {
    const job = await manager.create(req())
    expect(job).toMatchObject({ id: 'job-1', status: 'queued', kind: 'translate', source: 'a.srt' })
    await until(() => pending.length === 1)
    expect(pending).toHaveLength(1)
    expect((await manager.get('job-1')).status).toBe('running')
    expect(pending[0].logJobId).toBe('job-1')
    expect(existsSync(join(workRoot, 'job-1'))).toBe(true)
    done(pending[0])
    await until(async () => (await manager.get('job-1')).status === 'completed')
    const j = await manager.get('job-1')
    expect(j).toMatchObject({ status: 'completed', result: { outputs: ['/out/a.pt-BR.srt'] } })
    expect(j.finishedAt).not.toBeNull()
    expect(existsSync(join(workRoot, 'job-1'))).toBe(false)
    expect(events.at(-1)).toMatchObject({ id: 'job-1', status: 'completed' })
  })

  it('concorrência e FIFO', async () => {
    for (let i = 0; i < 3; i++) await manager.create(req())
    await tick()
    expect(pending.map((p) => p.id)).toEqual(['job-1', 'job-2'])
    expect(manager.isBusy()).toBe(true)
    done(pending[1])
    await tick()
    expect(pending.map((p) => p.id)).toEqual(['job-1', 'job-2', 'job-3'])
  })

  it('cancel: na fila não executa; rodando aborta e vira cancelled', async () => {
    concurrency = 1
    await manager.create(req())
    await manager.create(req())
    await tick()
    await manager.cancel('job-2')
    expect((await manager.get('job-2')).status).toBe('cancelled')
    await manager.cancel('job-1')
    await tick()
    expect((await manager.get('job-1')).status).toBe('cancelled')
    expect(existsSync(join(workRoot, 'job-1'))).toBe(false)
    expect(pending.map((p) => p.id)).toEqual(['job-1'])
    await expect(manager.cancel('job-1')).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
    await expect(manager.cancel('nope')).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
  })

  it('falha: erro tipado e etapa; workdir mantido; retry retoma com os artefatos salvos', async () => {
    await manager.create(req())
    await tick()
    const p = pending[0]
    await p.hooks.onArtifacts({ probe: { tracks: [] } })
    p.reject(
      new StepFailure('translate', new AppError('LLM_UNAVAILABLE', 'down'), {
        outputs: [],
        warnings: []
      })
    )
    await tick()
    const j = await manager.get('job-1')
    expect(j).toMatchObject({
      status: 'failed',
      step: 'translate',
      error: { code: 'LLM_UNAVAILABLE', message: 'down' }
    })
    expect(existsSync(join(workRoot, 'job-1'))).toBe(true)

    const r = await manager.retry('job-1')
    expect(r).toMatchObject({ status: 'queued', attempt: 2, error: null })
    await tick()
    expect(pending[1].input.artifacts).toEqual({ probe: { tracks: [] } })
    await expect(manager.retry('job-1')).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
  })

  describe('resumo do log ao terminar', () => {
    const excerpt = { lines: ['{"msg":"w"}'], truncated: false }
    function withExcerpt(logExcerpt: (id: string) => Promise<typeof excerpt>): JobManager {
      return new JobManager({
        repo,
        batches: new BatchRepository(t.db),
        runner: {
          run: async () => ({ status: 'completed', result: { outputs: ['/o.srt'], warnings: [] } })
        },
        presets: testPresetSource(),
        workRoot,
        concurrency: async () => 1,
        emit: (e) => events.push(e),
        newId: () => `x-${++ids}`,
        logExcerpt,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined }
      })
    }

    it('grava o resumo em result.logExcerpt sem perder o resto do resultado', async () => {
      const m = withExcerpt(async () => excerpt)
      await m.init()
      const job = await m.create(req())
      await until(async () => (await repo.get(job.id))?.result?.logExcerpt !== undefined)
      expect((await repo.get(job.id))!.result).toMatchObject({
        outputs: ['/o.srt'],
        logExcerpt: excerpt
      })
      await m.dispose(100)
    })

    it('falha na leitura dos logs não falha o job', async () => {
      const m = withExcerpt(async () => {
        throw new Error('disk gone')
      })
      await m.init()
      const job = await m.create(req())
      await until(async () => (await repo.get(job.id))?.status === 'completed')
      await tick()
      const row = (await repo.get(job.id))!
      expect(row.status).toBe('completed')
      expect(row.result).toMatchObject({ outputs: ['/o.srt'] })
      expect(row.result?.logExcerpt).toBeUndefined()
      await m.dispose(100)
    })

    it('job sem resultado (falhou) ganha um resultado só com o resumo', async () => {
      const m = withExcerpt(async () => ({ lines: [], truncated: false }))
      ;(m as unknown as { deps: { runner: unknown } }).deps.runner = {
        run: async () => {
          throw new AppError('LLM_UNAVAILABLE', 'down')
        }
      }
      await m.init()
      const job = await m.create(req())
      await until(async () => (await repo.get(job.id))?.result?.logExcerpt !== undefined)
      const row = (await repo.get(job.id))!
      expect(row.status).toBe('failed')
      expect(row.result).toEqual({
        outputs: [],
        warnings: [],
        logExcerpt: { lines: [], truncated: false }
      })
      await m.dispose(100)
    })
  })

  describe('retry refaz a estimativa quando a tradução não terminou', () => {
    const estimate = (decision: 'confirmed' | 'needs-confirmation'): PreflightEstimate => ({
      model: { id: 'a/b', pricing: null, catalogFetchedAt: null },
      approximate: true,
      lines: { total: 2, cached: 0, toTranslate: 2, copies: 0, chunks: 1 },
      tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
      cost: { low: 0.01, high: 0.02 },
      decision
    })
    const failAt = async (
      artifacts: Record<string, unknown>,
      step: 'translate' | 'preflight' = 'translate'
    ): Promise<void> => {
      await manager.create(req())
      await tick()
      await pending[0].hooks.onArtifacts(artifacts as never)
      pending[0].reject(
        new StepFailure(step, new AppError('LLM_UNAVAILABLE', 'x'), { outputs: [], warnings: [] })
      )
      await tick()
    }

    it('estimativa aceita: descarta o preflight e marca preconfirmed', async () => {
      await failAt({
        probe: { tracks: [] },
        preflight: { estimate: estimate('confirmed'), coverage: { byReason: {} } }
      })
      await manager.retry('job-1')
      await tick()
      expect(pending[1].input.artifacts).toEqual({ probe: { tracks: [] }, preconfirmed: true })
    })

    it('cancelado na revisão: refaz e pede confirmação de novo', async () => {
      await failAt({
        probe: { tracks: [] },
        preflight: { estimate: estimate('needs-confirmation'), coverage: { byReason: {} } }
      })
      await manager.retry('job-1')
      await tick()
      expect(pending[1].input.artifacts).toEqual({ probe: { tracks: [] } })
    })
  })

  it('erro inesperado (não AppError) vira INTERNAL', async () => {
    await manager.create(req())
    await tick()
    pending[0].reject(
      new StepFailure('translate', new TypeError('bug'), { outputs: [], warnings: [] })
    )
    await tick()
    expect((await manager.get('job-1')).error).toEqual({ code: 'INTERNAL', message: 'bug' })
  })

  it('a linha de falha do job fica no log do job', async () => {
    await manager.create(req())
    await tick()
    pending[0].reject(
      new StepFailure('translate', new AppError('LLM_AUTH', 'x'), { outputs: [], warnings: [] })
    )
    await until(async () => (await manager.get('job-1')).status === 'failed')
    expect(logged).toContainEqual({ msg: 'job job-1 failed: LLM_AUTH x', jobId: 'job-1' })
  })

  it('remove só terminais: apaga o workdir e arquiva a linha', async () => {
    await manager.create(req())
    await tick()
    await expect(manager.remove('job-1')).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
    pending[0].reject(
      new StepFailure('translate', new AppError('LLM_AUTH', 'x'), { outputs: [], warnings: [] })
    )
    await tick()
    await manager.remove('job-1')
    expect(existsSync(join(workRoot, 'job-1'))).toBe(false)
    // A linha fica: o detalhe (resultado, erro) continua abrindo, só sai da Fila.
    expect(await manager.get('job-1')).toMatchObject({
      status: 'failed',
      error: { code: 'LLM_AUTH' },
      archivedAt: expect.any(String)
    })
    expect((await manager.list()).map((j) => j.id)).toEqual([])
    await expect(manager.remove('nope')).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    // Arquivar de novo não faz nada (nem muda a data).
    const first = (await manager.get('job-1')).archivedAt
    await manager.remove('job-1')
    expect((await manager.get('job-1')).archivedAt).toBe(first)
  })

  it('clearFinished arquiva só concluídos/cancelados, com workdir apagado', async () => {
    concurrency = 1
    await manager.create(req())
    await manager.create(req())
    await tick()
    await manager.cancel('job-2')
    expect(await manager.clearFinished()).toEqual(['job-2'])
    expect(existsSync(join(workRoot, 'job-2'))).toBe(false)
    expect(await manager.get('job-2')).toMatchObject({
      status: 'cancelled',
      archivedAt: expect.any(String)
    })
    expect((await manager.list()).map((j) => j.id)).toEqual(['job-1'])
    // O que roda (job-1) não é tocado.
    expect((await manager.get('job-1')).status).toBe('running')
    expect(await manager.clearFinished()).toEqual([])
  })

  describe('histórico e exclusão definitiva', () => {
    async function finished(id: string, status: JobStatus = 'completed'): Promise<void> {
      await repo.insert({
        id,
        kind: 'translate',
        spec: { kind: 'translate', source: join(root, `${id}.srt`) },
        status
      })
      mkdirSync(join(workRoot, id), { recursive: true })
    }

    it('history junta arquivados e terminais da Fila, sem os ativos, e marca archivedAt', async () => {
      await finished('f1')
      await finished('f2', 'failed')
      await finished('f3', 'running')
      await manager.remove('f1')
      const page = await manager.history({ limit: 10, offset: 0 })
      expect(page.total).toBe(2)
      expect(page.hasMore).toBe(false)
      expect(page.items.map((j) => j.id).sort()).toEqual(['f1', 'f2'])
      expect(page.items.find((j) => j.id === 'f1')!.archivedAt).toEqual(expect.any(String))
      expect(page.items.find((j) => j.id === 'f2')!.archivedAt).toBeUndefined()
      const first = await manager.history({ limit: 1, offset: 0, status: 'failed' })
      expect(first).toMatchObject({ total: 1, hasMore: false })
      const some = await manager.history({ limit: 1, offset: 0 })
      expect(some.hasMore).toBe(true)
    })

    it('purge por id apaga a linha e o workdir, arquivada ou não, e sai das métricas', async () => {
      await finished('p1')
      await finished('p2')
      await manager.remove('p1')
      mkdirSync(join(workRoot, 'p1'), { recursive: true }) // sobra no disco
      await expect(manager.purge({ id: 'p1' })).resolves.toEqual({ deleted: 1 })
      await expect(manager.purge({ id: 'p2' })).resolves.toEqual({ deleted: 1 })
      expect(existsSync(join(workRoot, 'p1'))).toBe(false)
      expect(existsSync(join(workRoot, 'p2'))).toBe(false)
      expect(await repo.get('p1')).toBeNull()
      expect(await repo.get('p2')).toBeNull()
      await expect(manager.purge({ id: 'p1' })).rejects.toMatchObject({ code: 'JOB_NOT_FOUND' })
    })

    it('purge recusa tarefa ativa e não apaga nada', async () => {
      await manager.create(req())
      await tick()
      expect((await manager.get('job-1')).status).toBe('running')
      await expect(manager.purge({ id: 'job-1' })).rejects.toMatchObject({
        code: 'JOB_INVALID_STATE'
      })
      await finished('q1', 'queued')
      await expect(manager.purge({ id: 'q1' })).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
      expect(await repo.get('job-1')).not.toBeNull()
      expect(existsSync(join(workRoot, 'q1'))).toBe(true)
    })

    it('purge por idade apaga só os arquivados há mais de N dias', async () => {
      for (const id of ['o1', 'o2', 'n1', 'fila']) await finished(id)
      await manager.remove('o1')
      await manager.remove('o2')
      await manager.remove('n1')
      const day = 86_400_000
      await t.db
        .update(jobs)
        .set({ archivedAt: new Date(Date.now() - 40 * day) })
        .where(inArray(jobs.id, ['o1', 'o2']))
      await t.db
        .update(jobs)
        .set({ archivedAt: new Date(Date.now() - 5 * day) })
        .where(eq(jobs.id, 'n1'))
      mkdirSync(join(workRoot, 'o1'), { recursive: true })
      await expect(manager.purge({ olderThanDays: 30 })).resolves.toEqual({ deleted: 2 })
      expect(await repo.get('o1')).toBeNull()
      expect(await repo.get('o2')).toBeNull()
      expect(existsSync(join(workRoot, 'o1'))).toBe(false)
      expect(await repo.get('n1')).not.toBeNull()
      // Terminal na Fila (não arquivado) nunca entra na limpeza por idade.
      expect(await repo.get('fila')).not.toBeNull()
      await expect(manager.purge({ olderThanDays: 30 })).resolves.toEqual({ deleted: 0 })
    })
  })

  describe('arquivados', () => {
    const preflight = {
      estimate: { decision: 'confirmed' },
      coverage: { total: 1 },
      prompt: { system: 's' },
      sample: [{ id: 1 }],
      repeats: { group: 'g', hashes: ['h'], tokens: [1] }
    }

    async function seed(
      id: string,
      status: JobStatus,
      artifacts: Record<string, unknown>,
      spec: unknown = { kind: 'translate', source: join(root, 'a.srt'), trackId: 2 }
    ): Promise<void> {
      await repo.insert({ id, kind: 'translate', spec, status })
      await repo.update(id, {
        artifacts,
        result: { outputs: ['/o/a.srt'], warnings: [], usage: { cost: 0.5 } } as never
      })
      mkdirSync(join(workRoot, id), { recursive: true })
    }

    it('poda as etapas de retomada e guarda o que o detalhe mostra', async () => {
      await seed('old', 'completed', {
        probe: { tracks: [] },
        extract: { files: [{ path: '/x', size: 1, sha256: 'h', trackId: 2, language: 'ja' }] },
        translate: { file: { path: '/t' } },
        validate: { ok: true },
        write: { outputs: ['/o'] },
        preflight,
        patch: { base: {} },
        replace: { subtitle: '/s' },
        preconfirmed: true
      })
      await manager.remove('old')
      const row = (await repo.get('old'))!
      expect(row.archivedAt).toBeInstanceOf(Date)
      expect(row.artifacts).toEqual({
        preflight: {
          estimate: preflight.estimate,
          coverage: preflight.coverage,
          prompt: preflight.prompt,
          sample: preflight.sample
        },
        archived: { sourceLang: 'ja' }
      })
      expect(await manager.preflight('old')).toMatchObject({
        coverage: { total: 1 },
        prompt: { system: 's' }
      })
      expect(await manager.get('old')).toMatchObject({
        result: { usage: { cost: 0.5 } },
        translation: { sourceLang: 'ja' }
      })
    })

    it('job anterior à migração (sem artefatos) arquiva e abre', async () => {
      await seed('legacy', 'cancelled', {}, { kind: 'translate', source: join(root, 'a.srt') })
      await manager.remove('legacy')
      expect((await repo.get('legacy'))!.artifacts).toEqual({})
      expect(await manager.preflight('legacy')).toBeNull()
      expect(await manager.get('legacy')).toMatchObject({ status: 'cancelled' })
    })

    it('retry, retry-lines, retranslate e retryMany recusam arquivado', async () => {
      await seed('f', 'failed', {})
      await seed('w', 'completed-with-warnings', {})
      await repo.update('w', {
        result: { outputs: [], warnings: [], failedLines: [{ cueId: 1 }] } as never
      })
      await manager.remove('f')
      await manager.remove('w')
      await expect(manager.retry('f')).rejects.toMatchObject({ code: 'JOB_ARCHIVED' })
      await expect(manager.retryLines('w')).rejects.toMatchObject({ code: 'JOB_ARCHIVED' })
      await expect(manager.retranslate('w')).rejects.toMatchObject({ code: 'JOB_ARCHIVED' })
      expect(await manager.retryMany(['f'])).toEqual([])
      expect((await manager.get('f')).status).toBe('failed')
    })

    it('arquivados continuam em stats e fora das entradas em uso', async () => {
      await seed('f', 'failed', {})
      await manager.remove('f')
      expect((await manager.statsRows()).map((r) => r.status)).toEqual(['failed'])
      expect([...(await manager.inputsInUse())]).toEqual([])
    })

    it('a coleta apaga o workdir que sobrou de um arquivado', async () => {
      await seed('f', 'failed', {})
      await manager.remove('f')
      mkdirSync(join(workRoot, 'f'), { recursive: true })
      await manager.collectGarbage()
      expect(existsSync(join(workRoot, 'f'))).toBe(false)
    })
  })

  it('inputsInUse: entradas de todo job que ainda pode rodar (retry incluído), não dos concluídos', async () => {
    const insert = (id: string, status: JobStatus, spec: unknown): Promise<unknown> =>
      repo.insert({ id, kind: 'pipeline', spec, status })
    await insert('q', 'queued', {
      kind: 'pipeline',
      source: '/v/q.mkv',
      externalSubtitle: { path: '/c/1.srt' }
    })
    await insert('f', 'failed', {
      kind: 'pipeline',
      source: '/v/f.mkv',
      externalSubtitle: { path: '/c/2.srt' }
    })
    await insert('i', 'interrupted', { kind: 'translate', source: '/c/3.srt' })
    await insert('x', 'cancelled', {
      kind: 'mux',
      source: '/v/x.mkv',
      subtitles: [{ path: '/c/4.srt' }]
    })
    await insert('d', 'completed', {
      kind: 'pipeline',
      source: '/v/d.mkv',
      externalSubtitle: { path: '/c/5.srt' }
    })
    await insert('w', 'completed-with-warnings', { kind: 'translate', source: '/c/6.srt' })
    expect([...(await manager.inputsInUse())].sort()).toEqual([
      '/c/1.srt',
      '/c/2.srt',
      '/c/3.srt',
      '/c/4.srt',
      '/v/f.mkv',
      '/v/q.mkv',
      '/v/x.mkv'
    ])
  })

  it('clearFinished mantém o lote e o batchId dos arquivados', async () => {
    const batches = new BatchRepository(t.db)
    const b = { name: '', kind: 'translate' as const, root: null, options: {} }
    const job = (id: string, status: 'cancelled' | 'failed'): NewJob => ({
      id,
      kind: 'translate' as const,
      spec: { source: join(root, 'a.srt') },
      status
    })
    await batches.insertWithJobs({ ...b, id: 'b1' }, [job('x1', 'cancelled')])
    await batches.insertWithJobs({ ...b, id: 'b2' }, [job('x2', 'cancelled'), job('x3', 'failed')])
    expect((await manager.clearFinished()).sort()).toEqual(['x1', 'x2'])
    // O lote do histórico continua: o arquivado aponta para ele.
    expect(await batches.get('b1')).not.toBeNull()
    expect((await repo.get('x1'))!.batchId).toBe('b1')
    await manager.collectGarbage()
    expect(await batches.get('b1')).not.toBeNull()
    // Na Fila, só o lote que ainda tem trabalho.
    expect((await batches.list()).map((x) => x.id)).toEqual(['b2'])
    expect(await batches.counts('b2')).toEqual({ failed: 1 })
  })

  it('collectGarbage remove workdirs órfãos e lotes sem jobs', async () => {
    const batches = new BatchRepository(t.db)
    await batches.insertWithJobs(
      { id: 'b1', name: '', kind: 'translate', root: null, options: {} },
      []
    )
    mkdirSync(join(workRoot, 'ghost'), { recursive: true })
    await manager.collectGarbage()
    expect(existsSync(join(workRoot, 'ghost'))).toBe(false)
    expect(await batches.get('b1')).toBeNull()
  })

  it('isPresetInUse considera jobs não terminais', async () => {
    concurrency = 1
    await manager.create(req())
    await tick()
    expect(await manager.isPresetInUse('p-test')).toBe(true)
    expect(await manager.isPresetInUse('other')).toBe(false)
    done(pending[0])
    await tick()
    expect(await manager.isPresetInUse('p-test')).toBe(false)
  })

  it('dispose aborta e marca interrupted (não cancelled)', async () => {
    await manager.create(req())
    await tick()
    await manager.dispose(500)
    expect((await manager.get('job-1')).status).toBe('interrupted')
    await expect(manager.create(req())).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  describe('shutdown: races com start() e escritas tardias', () => {
    it('dispose() durante start() suspenso em I/O não inicia runner.run e devolve o job à fila', async () => {
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      const update = repo.update.bind(repo)
      let reached = false
      vi.spyOn(repo, 'update').mockImplementation(async (id, patch) => {
        if (patch.status === 'running') {
          reached = true
          await gate
        }
        return update(id, patch)
      })
      await manager.create(req())
      await until(() => reached)
      const disposing = manager.dispose(1000)
      release()
      await disposing
      expect(pending).toHaveLength(0)
      expect((await repo.get('job-1'))!.status).toBe('queued')
      expect(logged.filter((l) => /failed/.test(l.msg))).toEqual([])
    })

    it('dispose() concorrente devolve a mesma espera (idempotente)', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      const a = manager.dispose(500)
      const b = manager.dispose(500)
      await Promise.all([a, b])
      expect((await repo.get('job-1'))!.status).toBe('interrupted')
    })

    it('timeout do dispose: callbacks tardios não leem nem escrevem no banco fechado', async () => {
      await manager.dispose(10)
      const stuck: Pending[] = []
      const m2 = new JobManager({
        repo,
        // Runner que ignora o abort (sidecar travado): só termina quando o kill acontece.
        runner: {
          run: (input, hooks) =>
            new Promise<RunOutcome>((resolve, reject) => {
              stuck.push({
                id: basename(input.workDir),
                input,
                hooks,
                resolve,
                reject,
                logJobId: undefined
              })
            })
        },
        presets: testPresetSource(),
        workRoot,
        concurrency: async () => 2,
        emit: (e) => events.push(e),
        newId: () => `late-${++ids}`,
        log: {
          info: (m) => logged.push({ msg: m, jobId: undefined }),
          warn: (m) => logged.push({ msg: m, jobId: undefined }),
          error: (m) => logged.push({ msg: m, jobId: undefined })
        }
      })
      await m2.init()
      await m2.create(req())
      await m2.create(req())
      await until(() => stuck.length === 2)

      await m2.dispose(20)
      expect((await repo.get(stuck[0].id))!.status).toBe('interrupted')
      expect((await repo.get(stuck[1].id))!.status).toBe('interrupted')

      // Banco "fechado": qualquer acesso lança, como o LibSQL após `close()`.
      const closed = (): never => {
        throw new Error('database closed')
      }
      const get = vi.spyOn(repo, 'get').mockImplementation(async () => closed())
      const update = vi.spyOn(repo, 'update').mockImplementation(async () => closed())
      events.length = 0
      logged.length = 0

      // Kill dos sidecars acorda os handlers: um falha, o outro conclui; hooks ainda disparam.
      await expect(stuck[0].hooks.onStep('mux')).resolves.toBeUndefined()
      stuck[0].hooks.onProgress({
        step: 'translate',
        translation: { done: 1, total: 2, cached: 0 }
      })
      stuck[0].reject(new Error('killed by SIGTERM'))
      done(stuck[1])
      await tick()

      expect(get).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
      expect(events).toEqual([])
      expect(logged.filter((l) => /bookkeeping failed|failed unexpectedly/.test(l.msg))).toEqual([])
      expect(logged.map((l) => l.msg)).toContain(
        `job ${stuck[0].id} settled (failed) after shutdown; state left for next boot`
      )
      vi.restoreAllMocks()
    })

    it('job que termina no limite do prazo mantém o estado final', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      // Responde ao abort só depois do prazo, concluindo em vez de cancelar.
      done(pending[0])
      await manager.dispose(500)
      expect((await repo.get('job-1'))!.status).toBe('completed')
    })
  })

  it('init: running vira interrupted, órfãos e terminais antigos têm o workdir removido', async () => {
    await manager.dispose(100)
    await repo.insert({ id: 'old-run', kind: 'translate', spec: {}, status: 'running' })
    await repo.insert({ id: 'old-fail', kind: 'translate', spec: {}, status: 'failed' })
    await repo.update('old-fail', { finishedAt: new Date(Date.now() - 8 * 86_400_000) })
    await repo.insert({ id: 'new-fail', kind: 'translate', spec: {}, status: 'failed' })
    await repo.update('new-fail', { finishedAt: new Date() })
    for (const d of ['old-run', 'old-fail', 'new-fail', 'orphan'])
      mkdirSync(join(workRoot, d), { recursive: true })
    const old = new Date(Date.now() - 8 * 86_400_000)
    utimesSync(join(workRoot, 'orphan'), old, old)

    const m2 = new JobManager({
      repo,
      runner: { run: vi.fn() },
      presets: testPresetSource(),
      workRoot,
      concurrency: async () => 1,
      emit: () => undefined
    })
    await m2.init()
    expect((await repo.get('old-run'))!.status).toBe('interrupted')
    expect(readdirSync(workRoot).sort()).toEqual(['new-fail', 'old-run'])
    await m2.dispose(10)
  })

  it('progresso: evento com throttle e persistência por chunk', async () => {
    await manager.create(req())
    await tick()
    const h = pending[0].hooks
    h.onProgress({ step: 'translate', translation: { done: 40, total: 100, cached: 0 } })
    h.onProgress({ step: 'translate', translation: { done: 41, total: 100, cached: 0 } })
    await tick()
    expect((await manager.get('job-1')).progress.translation?.done).toBe(41)
    expect(events.filter((e) => e.status === 'running').length).toBeLessThanOrEqual(2)
  })

  describe('escritas de progresso: ordem e guarda', () => {
    const chunk = (done: number): Parameters<RunHooks['onProgress']>[0] => ({
      step: 'translate',
      translation: { done, total: 100, cached: 0 }
    })

    /** Atrasa só as escritas de progresso (latência assimétrica frente às transições). */
    function slowProgress(): { release(): void; writes: number[] } {
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      const writes: number[] = []
      const guarded = repo.updateWhileRunning.bind(repo)
      vi.spyOn(repo, 'updateWhileRunning').mockImplementation(async (id, patch) => {
        if (patch.progress?.translation) {
          await gate
          writes.push(patch.progress.translation.done)
        }
        return guarded(id, patch)
      })
      return { release, writes }
    }

    it('progresso lento não sobrescreve o estado final após finish()', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      const slow = slowProgress()
      pending[0].hooks.onProgress(chunk(40))
      done(pending[0])
      await tick()
      // A transição terminal espera o progresso pendente: nada terminou ainda.
      expect((await repo.get('job-1'))!.status).toBe('running')
      slow.release()
      await until(async () => (await repo.get('job-1'))!.status === 'completed')
      const row = (await repo.get('job-1'))!
      expect(slow.writes).toEqual([40])
      // Uma escrita atrasada pós-`finish` traria `step: 'translate'` de volta.
      expect(row.progress.step).toBeNull()
    })

    it('snapshots pendentes coalescem numa escrita só com o mais recente', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      const slow = slowProgress()
      for (const n of [10, 20, 30, 40]) pending[0].hooks.onProgress(chunk(n))
      await tick()
      slow.release()
      await until(() => slow.writes.length >= 1)
      await tick()
      expect(slow.writes).toEqual([40])
      expect((await repo.get('job-1'))!.progress.translation?.done).toBe(40)
    })

    it('onStep espera o progresso pendente e vence na ordem', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      const slow = slowProgress()
      pending[0].hooks.onProgress(chunk(40))
      const step = pending[0].hooks.onStep('mux')
      await tick()
      expect((await repo.get('job-1'))!.step).toBeNull()
      slow.release()
      await step
      const row = (await repo.get('job-1'))!
      expect(row.step).toBe('mux')
      expect(row.progress).toEqual({ step: 'mux' })
    })

    it('progresso tardio não reverte pause (awaiting-confirmation)', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      const slow = slowProgress()
      pending[0].hooks.onProgress(chunk(40))
      pending[0].resolve({ status: 'awaiting-confirmation', result: { outputs: [], warnings: [] } })
      slow.release()
      await until(async () => (await repo.get('job-1'))!.status === 'awaiting-confirmation')
      await tick()
      const row = (await repo.get('job-1'))!
      expect(row.status).toBe('awaiting-confirmation')
      expect(row.progress.step).toBe('preflight')
    })

    it('escrita de progresso em job que saiu de running não altera o banco', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      // Estado terminal gravado por fora (ex.: outro caminho já encerrou o job).
      await repo.update('job-1', { status: 'cancelled', progress: { step: null } })
      pending[0].hooks.onProgress(chunk(40))
      await tick()
      const row = (await repo.get('job-1'))!
      expect(row.status).toBe('cancelled')
      expect(row.progress).toEqual({ step: null })
    })

    it('falha numa escrita de progresso não trava as seguintes', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      const guarded = repo.updateWhileRunning.bind(repo)
      let first = true
      vi.spyOn(repo, 'updateWhileRunning').mockImplementation(async (id, patch) => {
        if (first && patch.progress?.translation) {
          first = false
          throw new Error('SQLITE_BUSY')
        }
        return guarded(id, patch)
      })
      pending[0].hooks.onProgress(chunk(10))
      await tick()
      pending[0].hooks.onProgress(chunk(20))
      await tick()
      expect((await repo.get('job-1'))!.progress.translation?.done).toBe(20)
      done(pending[0])
      await until(async () => (await repo.get('job-1'))!.status === 'completed')
    })
  })

  it('awaiting-confirmation libera o slot; confirm retoma com a decisão confirmada', async () => {
    concurrency = 1
    await manager.create(req())
    await manager.create(req())
    await until(() => pending.length === 1)
    const estimate = {
      model: { id: 'a/b', pricing: null, catalogFetchedAt: null },
      approximate: true,
      lines: { total: 1, cached: 0, toTranslate: 1, copies: 0, chunks: 1 },
      tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
      cost: null,
      decision: 'needs-confirmation' as const
    }
    await pending[0].hooks.onArtifacts({
      preflight: { estimate, coverage: { byReason: {} } as never }
    })
    pending[0].resolve({
      status: 'awaiting-confirmation',
      result: { outputs: [], warnings: [], preflight: estimate }
    })
    await until(() => pending.length === 2) // o slot foi liberado para o job-2
    const j = await manager.get('job-1')
    expect(j).toMatchObject({ status: 'awaiting-confirmation', finishedAt: null })
    expect(j.result?.preflight?.decision).toBe('needs-confirmation')
    expect(existsSync(join(workRoot, 'job-1'))).toBe(true)
    expect(await manager.preflight('job-1')).toEqual({ estimate, coverage: { byReason: {} } })
    expect(await manager.isPresetInUse('p-test')).toBe(true)

    await expect(manager.confirm('job-2')).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
    expect((await manager.confirm('job-1')).status).toBe('queued')
    done(pending[1])
    await until(() => pending.length === 3)
    expect(pending[2].input.artifacts.preflight?.estimate.decision).toBe('confirmed')
  })

  describe('memory (ignorar traduções salvas)', () => {
    const estimate = {
      model: { id: 'a/b', pricing: null, catalogFetchedAt: null },
      approximate: true,
      lines: { total: 1, cached: 1, toTranslate: 0, copies: 0, chunks: 0 },
      tokens: { input: { low: 0, high: 0 }, output: { low: 0, high: 0 } },
      cost: null,
      decision: 'needs-confirmation' as const
    }
    const specMemory = async (id: string): Promise<unknown> =>
      ((await repo.get(id))!.spec as { memory?: string }).memory

    it("congela no spec (padrão 'use') e expõe no job", async () => {
      expect((await manager.create(req())).memory).toBe('use')
      expect((await manager.create({ ...req(), memory: 'skip' } as JobCreateRequest)).memory).toBe(
        'skip'
      )
      expect(await specMemory('job-2')).toBe('skip')
    })

    it('retry herda a escolha original; trocar descarta preflight e tradução', async () => {
      await manager.create({ ...req(), memory: 'skip' } as JobCreateRequest)
      await tick()
      // Tradução concluída (arquivo confere): o retry mantém o preflight dela.
      writeFileSync(join(root, 't.srt'), 'x')
      const translated = {
        file: { ...(await fileArtifact(join(root, 't.srt'))), format: 'srt' as const },
        failedLines: [],
        usage: { requests: 1, promptTokens: 1, completionTokens: 1, cachedTokens: 0, cost: 0 },
        cache: { hits: 0, misses: 1, skipped: true }
      }
      const artifacts = {
        probe: { tracks: [] },
        preflight: { estimate, coverage: { byReason: {} } as never },
        translate: translated as never
      }
      await pending[0].hooks.onArtifacts(artifacts)
      pending[0].reject(
        new StepFailure('write', new AppError('LLM_UNAVAILABLE', 'x'), {
          outputs: [],
          warnings: []
        })
      )
      await tick()

      expect((await manager.retry('job-1')).memory).toBe('skip')
      await tick()
      expect(pending[1].input.spec).toMatchObject({ memory: 'skip' })
      expect(pending[1].input.artifacts).toEqual(artifacts)
      pending[1].reject(
        new StepFailure('write', new AppError('LLM_UNAVAILABLE', 'x'), {
          outputs: [],
          warnings: []
        })
      )
      await tick()

      expect((await manager.retry('job-1', 'use')).memory).toBe('use')
      await tick()
      expect(pending[2].input.spec).toMatchObject({ memory: 'use' })
      expect(pending[2].input.artifacts).toEqual({ probe: { tracks: [] } })
    })

    it('retry reuses the frozen cleanup, also when the memory choice changes', async () => {
      const cleanup = {
        hearingImpaired: true,
        keepLyrics: true,
        removeTags: false,
        removeEmoji: false
      }
      await manager.create({ ...req(), cleanup } as JobCreateRequest)
      await tick()
      for (const [attempt, memory] of [undefined, 'skip' as const].entries()) {
        pending[attempt].reject(
          new StepFailure('translate', new AppError('LLM_UNAVAILABLE', 'x'), {
            outputs: [],
            warnings: []
          })
        )
        await tick()
        await manager.retry('job-1', memory)
        await tick()
        expect(pending[attempt + 1].input.spec).toMatchObject({ cleanup })
      }
    })

    it('retry com memory num job que não traduz: INVALID_INPUT', async () => {
      writeFileSync(join(root, 'a.mkv'), 'x')
      await manager.create({ kind: 'extract', source: join(root, 'a.mkv'), trackIds: [1] })
      await tick()
      pending[0].reject(
        new StepFailure('extract', new AppError('EXTRACT_FAILED', 'x'), {
          outputs: [],
          warnings: []
        })
      )
      await tick()
      expect((await manager.get('job-1')).memory).toBeUndefined()
      await expect(manager.retry('job-1', 'skip')).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    })

    it('revisão: setMemory refaz só o preflight e força nova confirmação', async () => {
      await manager.create(req())
      await tick()
      await pending[0].hooks.onArtifacts({
        preflight: { estimate, coverage: { byReason: {} } as never }
      })
      pending[0].resolve({
        status: 'awaiting-confirmation',
        result: { outputs: [], warnings: [], preflight: estimate }
      })
      await until(async () => (await manager.get('job-1')).status === 'awaiting-confirmation')

      // Mesma escolha: nada muda.
      expect((await manager.setMemory('job-1', 'use')).status).toBe('awaiting-confirmation')
      const j = await manager.setMemory('job-1', 'skip')
      expect(j).toMatchObject({ status: 'queued', memory: 'skip', result: null })
      await until(() => pending.length === 2)
      expect(pending[1].input.spec).toMatchObject({ memory: 'skip' })
      expect(pending[1].input.artifacts).toEqual({ reestimate: true })
      await expect(manager.setMemory('job-1', 'use')).rejects.toMatchObject({
        code: 'JOB_INVALID_STATE'
      })
    })
  })

  describe('revisão: setModel', () => {
    const estimate: PreflightEstimate = {
      model: { id: 'a/b', pricing: null, catalogFetchedAt: null },
      approximate: true,
      lines: { total: 1, cached: 0, toTranslate: 1, copies: 0, chunks: 1 },
      tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
      cost: null,
      decision: 'needs-confirmation'
    }
    const awaitReview = async (): Promise<void> => {
      await manager.create(req())
      await tick()
      await pending[0].hooks.onArtifacts({
        preflight: { estimate, coverage: { byReason: {} } as never }
      })
      pending[0].resolve({
        status: 'awaiting-confirmation',
        result: { outputs: [], warnings: [], preflight: estimate }
      })
      await until(async () => (await manager.get('job-1')).status === 'awaiting-confirmation')
    }

    it('troca o modelo congelado, refaz só o preflight e força nova confirmação', async () => {
      await awaitReview()
      const before = (await manager.get('job-1')).translation!
      // Mesmo modelo: nada muda.
      expect((await manager.setModel('job-1', before.model!)).status).toBe('awaiting-confirmation')

      const j = await manager.setModel('job-1', 'acme/other')
      expect(j).toMatchObject({
        status: 'queued',
        result: null,
        translation: { model: 'acme/other', preset: before.preset }
      })
      await until(() => pending.length === 2)
      expect(pending[1].input.spec).toMatchObject({ preset: { model: 'acme/other' } })
      expect(pending[1].input.artifacts).toEqual({ reestimate: true })
      await expect(manager.setModel('job-1', 'a/b')).rejects.toMatchObject({
        code: 'JOB_INVALID_STATE'
      })
    })

    it('num job que não traduz: JOB_INVALID_STATE fora da revisão', async () => {
      writeFileSync(join(root, 'a.mkv'), 'x')
      await manager.create({ kind: 'extract', source: join(root, 'a.mkv'), trackIds: [1] })
      await tick()
      await expect(manager.setModel('job-1', 'a/b')).rejects.toMatchObject({
        code: 'JOB_INVALID_STATE'
      })
    })
  })

  describe('retranslate (sem o cache)', () => {
    it('cria um job novo com o spec congelado, memory skip, fora do lote, substituindo as saídas que existem', async () => {
      const published = join(root, 'a.pt-BR.srt')
      writeFileSync(published, 'old')
      await manager.create({ ...req(), deferConfirmToBatch: true } as JobCreateRequest)
      await until(() => pending.length === 1)
      pending[0].resolve({
        status: 'completed',
        result: { outputs: [published], warnings: [], subtitle: published }
      })
      await until(async () => (await manager.get('job-1')).status === 'completed')
      // O MKV de antes foi apagado: não entra no `replace`.
      await repo.update('job-1', {
        artifacts: { mux: { output: join(root, 'gone.mkv'), warnings: [] } }
      })

      const next = await manager.retranslate('job-1')
      expect(next).toMatchObject({ id: 'job-2', status: 'queued', memory: 'skip' })
      const row = (await repo.get('job-2'))!
      expect(row.spec).toMatchObject({ memory: 'skip', deferConfirmToBatch: false })
      expect(row.artifacts).toEqual({ replace: { subtitle: published } })
      // O job de antes fica como estava.
      expect((await manager.get('job-1')).status).toBe('completed')
    })

    it('só para job concluído que traduz', async () => {
      await manager.create(req())
      await until(() => pending.length === 1)
      await expect(manager.retranslate('job-1')).rejects.toMatchObject({
        code: 'JOB_INVALID_STATE'
      })
      done(pending[0], 'completed')
    })
  })

  it('dismissConsistency grava a flag no resultado de um job terminal com relatório', async () => {
    const consistency = {
      analyzedCues: 1,
      candidates: 1,
      terms: [],
      preset: { id: 'p', name: 'P' }
    }
    await manager.create(req())
    await manager.create(req())
    await until(() => pending.length === 2)
    pending[0].resolve({ status: 'completed', result: { outputs: [], warnings: [], consistency } })
    await until(async () => (await manager.get('job-1')).status === 'completed')
    await expect(manager.dismissConsistency('job-2')).rejects.toMatchObject({
      code: 'JOB_INVALID_STATE'
    })
    const j = await manager.dismissConsistency('job-1')
    expect(j.result).toMatchObject({ consistency, consistencyDismissed: true })
    expect((await manager.dismissConsistency('job-1')).result?.consistencyDismissed).toBe(true)
    done(pending[1])
    await until(async () => (await manager.get('job-2')).status === 'completed')
    // Sem relatório de consistência não há o que dispensar.
    await expect(manager.dismissConsistency('job-2')).rejects.toMatchObject({
      code: 'JOB_INVALID_STATE'
    })
  })

  it('as chaves de repetição do preflight saem ao confirmar e ao cancelar', async () => {
    concurrency = 2
    await manager.create(req())
    await manager.create(req())
    await until(() => pending.length === 2)
    const estimate = { decision: 'needs-confirmation' } as unknown as PreflightEstimate
    const repeats = { group: 'g', hashes: ['h1', 'h2'], tokens: [3, 4] }
    for (const p of pending.slice(0, 2)) {
      await p.hooks.onArtifacts({ preflight: { estimate, coverage: {} as never, repeats } })
      p.resolve({ status: 'awaiting-confirmation', result: { outputs: [], warnings: [] } })
    }
    const stored = async (id: string): Promise<Artifacts> =>
      (await repo.get(id))!.artifacts as Artifacts
    await until(async () => (await manager.get('job-2')).status === 'awaiting-confirmation')
    expect((await stored('job-1')).preflight?.repeats).toEqual(repeats)
    expect((await manager.awaitingPreflights([])).length).toBe(0)

    await manager.confirm('job-1')
    expect((await stored('job-1')).preflight).toMatchObject({ estimate: { decision: 'confirmed' } })
    expect((await stored('job-1')).preflight?.repeats).toBeUndefined()
    await until(() => pending.length === 3)
    expect(pending[2].input.artifacts.preflight?.repeats).toBeUndefined()

    expect((await manager.cancel('job-2')).status).toBe('cancelled')
    expect((await stored('job-2')).preflight?.repeats).toBeUndefined()
    expect((await stored('job-2')).preflight?.estimate).toEqual(estimate)
  })

  it('awaiting-confirmation sobrevive ao reinício (não vira interrupted) e pode ser cancelado', async () => {
    await manager.create(req())
    await until(() => pending.length === 1)
    pending[0].resolve({ status: 'awaiting-confirmation', result: { outputs: [], warnings: [] } })
    await until(async () => (await manager.get('job-1')).status === 'awaiting-confirmation')
    await manager.dispose(50)
    const m2 = new JobManager({
      repo,
      runner: { run: vi.fn() },
      presets: testPresetSource(),
      workRoot,
      concurrency: async () => 1,
      emit: () => undefined
    })
    await m2.init()
    expect((await m2.get('job-1')).status).toBe('awaiting-confirmation')
    expect((await m2.cancel('job-1')).status).toBe('cancelled')
    await m2.dispose(10)
  })
})

describe('JobManager: aquecimento do cache no lote', () => {
  const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHi\n'
  const PREFLIGHT = {
    preflight: { estimate: { decision: 'auto' }, coverage: {} }
  } as unknown as Artifacts
  const TRANSLATED = { ...PREFLIGHT, translate: {} } as unknown as Artifacts

  /** Lote de tradução com os arquivos na ordem dada; ids `b-1`, `b-2`… */
  async function batchOf(
    files: string[],
    over: Partial<Extract<JobCreateRequest, { kind: 'translate' }>> = {}
  ): Promise<void> {
    const specs = await Promise.all(
      files.map((f) => {
        writeFileSync(join(root, f), SRT)
        return resolveJobSpec(
          { kind: 'translate', source: join(root, f), presetId: 'p-test', ...over },
          testPresetSource()
        )
      })
    )
    await new BatchRepository(t.db).insertWithJobs(
      { id: 'b', name: '', kind: 'translate', root: null, options: {} },
      specs.map((spec, i) => ({ id: `b-${i + 1}`, kind: spec.kind, spec, status: 'queued' }))
    )
    manager.kick()
  }
  const run = (id: string): Pending => pending.filter((p) => p.id === id).at(-1)!
  const runs = (id: string): number => pending.filter((p) => p.id === id).length
  const status = (id: string, s: string): Promise<void> =>
    until(async () => (await manager.get(id)).status === s)

  /** Runner falso até a tradução: grava o preflight e respeita a espera. */
  async function toTranslate(p: Pending): Promise<boolean> {
    await p.hooks.onArtifacts(PREFLIGHT)
    const held = (await p.hooks.holdBeforeTranslate?.()) ?? false
    if (held) p.resolve({ status: 'held', result: { outputs: [], warnings: [] } })
    return held
  }

  it('o 2º espera na fila e é liberado quando o 1º grava a tradução, antes do fim dele', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    await status('b-2', 'queued')
    expect(events.at(-1)).toMatchObject({ id: 'b-2', status: 'queued' })
    expect((await manager.get('b-2')).startedAt).toBeNull()
    await tick()
    // Com slot livre, continua na fila: o preflight já está feito e o 1º não traduziu.
    expect(runs('b-2')).toBe(1)

    expect(await toTranslate(run('b-1'))).toBe(false)
    await run('b-1').hooks.onArtifacts(TRANSLATED)
    await until(() => runs('b-2') === 2)
    // Liberado com o 1º ainda rodando (gravação/mux).
    expect((await manager.get('b-1')).status).toBe('running')
    expect(run('b-2').input.artifacts.preflight).toBeDefined()
    expect(await toTranslate(run('b-2'))).toBe(false)
    done(run('b-1'))
    done(run('b-2'))
    await status('b-2', 'completed')
  })

  it('o 1º traduz com as vagas dos que esperam por ele (até jobs.concurrency)', async () => {
    concurrency = 4
    await batchOf(['Show - 01.srt', 'Show - 02.srt', 'Show - 03.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1 && runs('b-3') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    expect(await toTranslate(run('b-3'))).toBe(true)
    await status('b-3', 'queued')
    expect(await toTranslate(run('b-1'))).toBe(false)
    // Ele mais os 2 que esperam: 3 vagas (há 4).
    expect(await run('b-1').hooks.laneShare?.()).toBe(3)
    expect(logged.some((l) => l.msg.includes('3 queue slots'))).toBe(true)
    // Os demais do grupo nunca ganham vagas extras.
    await run('b-1').hooks.onArtifacts(TRANSLATED)
    await until(() => runs('b-2') === 2 && runs('b-3') === 2)
    expect(await run('b-2').hooks.laneShare?.()).toBe(1)
    // Ninguém mais esperando: o 1º volta a 1.
    expect(await run('b-1').hooks.laneShare?.()).toBe(1)
    for (const id of ['b-1', 'b-2', 'b-3']) await manager.cancel(id)
  })

  it('job avulso: 1 vaga', async () => {
    writeFileSync(join(root, 'a.srt'), SRT)
    const single = await manager.create(req())
    await until(() => pending.some((p) => p.id === single.id))
    expect(await run(single.id).hooks.laneShare?.()).toBe(1)
    await manager.cancel(single.id)
  })

  it('vagas extras limitadas por jobs.concurrency', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt', 'Show - 03.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    await until(() => runs('b-3') === 1)
    expect(await toTranslate(run('b-3'))).toBe(true)
    await status('b-3', 'queued')
    expect(await run('b-1').hooks.laneShare?.()).toBe(2)
    await manager.cancel('b-1')
    await manager.cancel('b-2')
    await manager.cancel('b-3')
  })

  it('o 1º falha ou é cancelado: os demais do grupo seguem', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt', 'Show - 03.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    await until(() => runs('b-3') === 1)
    expect(await toTranslate(run('b-3'))).toBe(true)
    await status('b-3', 'queued')
    run('b-1').reject(
      new StepFailure('translate', new AppError('LLM_UNAVAILABLE', 'down'), {
        outputs: [],
        warnings: []
      })
    )
    await status('b-1', 'failed')
    await until(() => runs('b-2') === 2 && runs('b-3') === 2)
    expect(await toTranslate(run('b-2'))).toBe(false)
    expect(await toTranslate(run('b-3'))).toBe(false)
    await manager.cancel('b-2')
    await manager.cancel('b-3')
  })

  it('cancelar o 1º também libera', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    await status('b-2', 'queued')
    await manager.cancel('b-1')
    await until(() => runs('b-2') === 2)
    expect(await toTranslate(run('b-2'))).toBe(false)
    await manager.cancel('b-2')
  })

  it('memory skip: sem espera', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt'], { memory: 'skip' })
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(false)
    await manager.cancel('b-1')
    await manager.cancel('b-2')
  })

  it('obras ou modelos diferentes no mesmo lote não se esperam', async () => {
    writeFileSync(join(root, 'Other - 01.srt'), SRT)
    await batchOf(['Show - 01.srt', 'Show - 02.srt'])
    const other = await resolveJobSpec(
      { kind: 'translate', source: join(root, 'Other - 01.srt'), presetId: 'p-test', model: 'c/d' },
      testPresetSource()
    )
    await new BatchRepository(t.db).insertWithJobs(
      { id: 'b2', name: '', kind: 'translate', root: null, options: {} },
      [{ id: 'o-1', kind: other.kind, spec: other, status: 'queued' }]
    )
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    await until(() => runs('o-1') === 1)
    expect(await toTranslate(run('o-1'))).toBe(false)
    for (const id of ['b-1', 'b-2', 'o-1']) await manager.cancel(id)
  })

  it('confirmar o lote não solta o 2º antes de o 1º voltar à fila', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    for (const id of ['b-1', 'b-2']) {
      await run(id).hooks.onArtifacts(PREFLIGHT)
      run(id).resolve({ status: 'awaiting-confirmation', result: { outputs: [], warnings: [] } })
      await status(id, 'awaiting-confirmation')
    }
    await manager.confirmMany(['b-2', 'b-1'])
    await until(() => runs('b-1') === 2)
    await tick()
    expect(runs('b-2')).toBe(1)
    expect((await manager.get('b-2')).status).toBe('queued')
    await manager.cancel('b-1')
    await until(() => runs('b-2') === 2)
    await manager.cancel('b-2')
  })

  it('reinício com o 1º interrompido: os demais seguem, sem ficar presos', async () => {
    await batchOf(['Show - 01.srt', 'Show - 02.srt'])
    await until(() => runs('b-1') === 1 && runs('b-2') === 1)
    expect(await toTranslate(run('b-2'))).toBe(true)
    await status('b-2', 'queued')
    await manager.dispose(50)
    expect((await manager.get('b-1')).status).toBe('interrupted')

    const started: Pending[] = []
    const m2 = new JobManager({
      repo,
      runner: {
        run: (input, hooks) =>
          new Promise<RunOutcome>((resolve, reject) =>
            started.push({
              id: basename(input.workDir),
              input,
              hooks,
              resolve,
              reject,
              logJobId: undefined
            })
          )
      },
      presets: testPresetSource(),
      workRoot,
      concurrency: async () => 2,
      emit: () => undefined
    })
    await m2.init()
    await until(() => started.some((p) => p.id === 'b-2'))
    const b2 = started.find((p) => p.id === 'b-2')!
    expect(await b2.hooks.holdBeforeTranslate?.()).toBe(false)
    b2.resolve({ status: 'completed', result: { outputs: [], warnings: [] } })

    // Retomar o 1º não o faz esperar ninguém.
    await m2.retry('b-1')
    await until(() => started.some((p) => p.id === 'b-1'))
    expect(await started.find((p) => p.id === 'b-1')!.hooks.holdBeforeTranslate?.()).toBe(false)
    await m2.dispose(10)
  })
})
