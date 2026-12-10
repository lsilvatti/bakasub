import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobResult } from '../../shared/ipc-contract'
import { TEST_PRESET, testPresetSource } from '../presets/test-presets'
import { BatchRepository } from '../database/repositories/batch.repository'
import { JobRepository } from '../database/repositories/job.repository'
import { openTestDatabase } from '../database/test-db'
import { AppError } from '../errors'
import { JobManager } from '../jobs/job-manager'
import { StepFailure, type RunHooks, type RunOutcome } from '../jobs/job-runner'
import type { JobSpec } from '../jobs/job-spec'
import type { MkvInfo } from '../media/mkv-probe'
import { BatchService, type BatchServiceDeps } from './batch-service'

const tracks = (lang: string): MkvInfo => ({
  attachments: 0,
  subtitles: [
    {
      id: 2,
      codecId: 'S_TEXT/UTF8',
      format: 'srt',
      language: lang,
      default: false,
      forced: false,
      eventCount: 300
    },
    {
      id: 3,
      codecId: 'S_TEXT/ASS',
      format: 'ass',
      language: lang,
      default: true,
      forced: false,
      eventCount: 300
    },
    {
      id: 4,
      codecId: 'S_HDMV/PGS',
      format: null,
      unsupported: 'image-based',
      default: false,
      forced: false
    }
  ]
})

let t: Awaited<ReturnType<typeof openTestDatabase>>
let root: string
let out: string
let runs: {
  spec: JobSpec
  hooks: RunHooks
  resolve(o: RunOutcome): void
  reject(e: unknown): void
}[]
let jobs: JobManager
let svc: BatchService
let probe: ReturnType<typeof vi.fn>

async function until(cond: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 3000
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(async () => {
  t = await openTestDatabase()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-batch-')))
  out = join(root, 'out')
  mkdirSync(join(root, 'show', 'S02'), { recursive: true })
  mkdirSync(out)
  for (const f of ['ep1.mkv', 'ep2.mkv', 'broken.mkv']) writeFileSync(join(root, 'show', f), 'x')
  writeFileSync(join(root, 'show', 'S02', 'ep1.mkv'), 'x')
  writeFileSync(join(root, 'show', 'ep1.en.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHi\n')
  runs = []
  probe = vi.fn(async (p: string) => {
    if (p.endsWith('broken.mkv')) throw new AppError('MEDIA_TOOL_FAILED', 'mkvmerge: bad file')
    return tracks('en')
  })
  const presets = testPresetSource()
  jobs = new JobManager({
    repo: new JobRepository(t.db),
    runner: {
      run: (input, hooks) =>
        new Promise<RunOutcome>((resolve, reject) => {
          runs.push({ spec: input.spec, hooks, resolve, reject })
          hooks.signal.addEventListener('abort', () =>
            reject(
              new StepFailure('mux', new AppError('CANCELLED', 'x'), { outputs: [], warnings: [] })
            )
          )
        })
    },
    presets,
    workRoot: join(root, 'work'),
    concurrency: () => 1,
    emit: () => undefined
  })
  await jobs.init()
  let n = 0
  svc = new BatchService({
    batches: new BatchRepository(t.db),
    jobs,
    mkv: { probe: probe as unknown as BatchServiceDeps['mkv']['probe'] },
    presets,
    preferredSourceLangs: async () => ['en'],
    newId: () => `batch-${++n}`
  })
})
afterEach(async () => {
  await jobs.dispose(100)
  t.close()
})

describe('BatchService.plan', () => {
  it('pipeline de pasta recursiva: uma faixa por arquivo (ASS > SRT), falhas de probe no plano', async () => {
    const plan = await svc.plan({
      kind: 'pipeline',
      source: { type: 'folder', path: join(root, 'show'), recursive: true }
    })
    expect(plan.root).toBe(join(root, 'show'))
    expect(plan.items.map((i) => [i.relPath, i.selected, i.skipped ?? null])).toEqual([
      ['broken.mkv', [], 'probe-failed'],
      ['ep1.mkv', [3], null],
      ['ep2.mkv', [3], null],
      [join('S02', 'ep1.mkv'), [3], null]
    ])
    expect(plan.items[0].error).toBe('mkvmerge: bad file')
    expect(plan.items[1].tracks).toHaveLength(3)
  })

  it('extract: todas as faixas de texto', async () => {
    const plan = await svc.plan({
      kind: 'extract',
      source: { type: 'files', paths: [join(root, 'show', 'ep1.mkv')] }
    })
    expect(plan.root).toBeNull()
    expect(plan.items[0].selected).toEqual([2, 3])
  })

  it('translate: só legendas, sem probe; recusados listados', async () => {
    const plan = await svc.plan({
      kind: 'translate',
      source: {
        type: 'files',
        paths: [join(root, 'show', 'ep1.en.srt'), join(root, 'show', 'ep1.mkv')]
      }
    })
    expect(plan.items.map((i) => i.relPath)).toEqual(['ep1.en.srt'])
    expect(plan.rejected).toEqual([{ path: join(root, 'show', 'ep1.mkv'), reason: 'extension' }])
    expect(probe).not.toHaveBeenCalled()
  })
})

describe('BatchService.create', () => {
  it('cria batch + jobs atomicamente; a saída fica ao lado de cada arquivo', async () => {
    const b = await svc.create({
      kind: 'pipeline',
      root: join(root, 'show'),
      items: [
        { path: join(root, 'show', 'ep1.mkv'), trackIds: [3] },
        { path: join(root, 'show', 'S02', 'ep1.mkv'), trackIds: [2] }
      ],
      presetId: 'p-test'
    })
    expect(b).toMatchObject({
      id: 'batch-1',
      name: 'show',
      kind: 'pipeline',
      total: 2,
      state: 'active'
    })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({ trackId: 3, outputDir: join(root, 'show') })
    runs[0].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({ trackId: 2, outputDir: join(root, 'show', 'S02') })
  })

  it('repassa outputMode (e o legado alsoWriteSubtitle) ao job do pipeline, e naming ao extract', async () => {
    await svc.create({
      kind: 'pipeline',
      root: null,
      items: [{ path: join(root, 'show', 'ep1.mkv'), trackIds: [3] }],
      presetId: 'p-test',
      options: { outputMode: 'subtitle' }
    })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({ outputMode: 'subtitle' })
    runs[0].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })

    await svc.create({
      kind: 'pipeline',
      root: null,
      items: [{ path: join(root, 'show', 'ep2.mkv'), trackIds: [3] }],
      presetId: 'p-test',
      options: { alsoWriteSubtitle: true }
    })
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({ outputMode: 'both' })
    runs[1].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })

    await svc.create({
      kind: 'extract',
      root: null,
      items: [{ path: join(root, 'show', 'ep2.mkv'), trackIds: [2, 3] }],
      options: { extractNaming: 'player' }
    })
    await until(() => runs.length === 3)
    expect(runs[2].spec).toMatchObject({ kind: 'extract', naming: 'player' })
  })

  it('saída ao lado de cada arquivo; arquivos avulsos ficam sem nome', async () => {
    const b = await svc.create({
      kind: 'extract',
      root: null,
      items: [{ path: join(root, 'show', 'ep2.mkv'), trackIds: [2, 3] }]
    })
    // O rótulo é montado na UI, no idioma dela.
    expect(b.name).toBeNull()
    expect((await svc.get(b.id)).name).toBeNull()
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({
      kind: 'extract',
      trackIds: [2, 3],
      outputDir: join(root, 'show')
    })
  })

  it('item inválido: nada é criado', async () => {
    await expect(
      svc.create({
        kind: 'pipeline',
        root: null,
        items: [{ path: join(root, 'show', 'ep1.mkv'), trackIds: [] }],
        presetId: 'p-test'
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(await svc.list()).toEqual([])
    expect(await jobs.list()).toEqual([])
  })

  it('cleanup applies to every translating job and is kept in the batch options', async () => {
    const cleanup = {
      hearingImpaired: true,
      keepLyrics: true,
      removeTags: true,
      removeEmoji: false
    }
    const b = await svc.create({
      kind: 'pipeline',
      root: null,
      items: ['ep1.mkv', 'ep2.mkv'].map((f) => ({ path: join(root, 'show', f), trackIds: [2] })),
      presetId: 'p-test',
      cleanup
    })
    expect((await new BatchRepository(t.db).get(b.id))?.options).toMatchObject({ cleanup })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({ cleanup })
    runs[0].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({ cleanup })
  })

  it('an invalid cleanup refuses the whole batch', async () => {
    await expect(
      svc.create({
        kind: 'translate',
        root: null,
        items: [{ path: join(root, 'show', 'ep1.en.srt') }],
        cleanup: { removeTags: true } as never
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(await jobs.list()).toEqual([])
  })

  it('sem presetId usa o preset padrão das configurações', async () => {
    await svc.create({
      kind: 'translate',
      root: null,
      items: [{ path: join(root, 'show', 'ep1.en.srt') }]
    })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({ preset: { id: 'p-test' } })
  })
})

describe('BatchService.create: legenda solta por item', () => {
  const show = (...p: string[]): string => join(root, 'show', ...p)
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nHi\n'
  const done: RunOutcome = { status: 'completed', result: { outputs: [], warnings: [] } }

  it('lote misto: itens com trackIds e itens com subtitle, na mesma criação', async () => {
    writeFileSync(show('S02', 'ep1.en.srt'), srt)
    await svc.create({
      kind: 'pipeline',
      root: show(),
      items: [
        { path: show('ep1.mkv'), subtitle: { path: show('ep1.en.srt'), language: 'en' } },
        { path: show('ep2.mkv'), trackIds: [3] },
        { path: show('S02', 'ep1.mkv'), subtitle: { path: show('S02', 'ep1.en.srt') } }
      ],
      presetId: 'p-test'
    })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({
      kind: 'pipeline',
      outputDir: show(),
      sourceLang: 'en',
      externalSubtitle: { path: show('ep1.en.srt'), format: 'srt', includeInMux: false }
    })
    expect(runs[0].spec).not.toHaveProperty('trackId')
    runs[0].resolve(done)
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({ trackId: 3, outputDir: show() })
    expect(runs[1].spec).not.toHaveProperty('externalSubtitle')
    runs[1].resolve(done)
    await until(() => runs.length === 3)
    // Sem idioma no item, vale o do nome do arquivo (como no `jobs:create`).
    expect(runs[2].spec).toMatchObject({
      outputDir: show('S02'),
      sourceLang: 'en',
      externalSubtitle: { path: show('S02', 'ep1.en.srt') }
    })
  })

  it('includeSourceSubtitle vale só para itens com legenda solta, e não com outputMode subtitle', async () => {
    await svc.create({
      kind: 'pipeline',
      root: show(),
      items: [
        { path: show('ep1.mkv'), subtitle: { path: show('ep1.en.srt') } },
        { path: show('ep2.mkv'), trackIds: [3] }
      ],
      presetId: 'p-test',
      options: { includeSourceSubtitle: true }
    })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({ externalSubtitle: { includeInMux: true } })
    runs[0].resolve(done)
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({ trackId: 3 })
    expect(runs[1].spec).not.toHaveProperty('externalSubtitle')
    runs[1].resolve(done)

    await svc.create({
      kind: 'pipeline',
      root: show(),
      items: [{ path: show('ep1.mkv'), subtitle: { path: show('ep1.en.srt') } }],
      presetId: 'p-test',
      options: { includeSourceSubtitle: true, outputMode: 'subtitle' }
    })
    await until(() => runs.length === 3)
    expect(runs[2].spec).toMatchObject({ externalSubtitle: { includeInMux: false } })
  })

  it('trackIds junto com subtitle, ou subtitle fora do pipeline, é INVALID_INPUT e nada é criado', async () => {
    const both = {
      path: show('ep1.mkv'),
      trackIds: [3],
      subtitle: { path: show('ep1.en.srt') }
    }
    await expect(
      svc.create({ kind: 'pipeline', root: null, items: [both], presetId: 'p-test' })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringContaining('item 0') })
    for (const kind of ['translate', 'extract'] as const)
      await expect(
        svc.create({
          kind,
          root: null,
          items: [{ path: show('ep1.en.srt'), subtitle: { path: show('ep1.en.srt') } }]
        })
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(await svc.list()).toEqual([])
  })

  it('recusa legenda fora da pasta do vídeo, relativa, inexistente ou de outra extensão', async () => {
    writeFileSync(show('ep1.txt'), 'x')
    const refused = async (subtitle: string, reason: string): Promise<void> => {
      await expect(
        svc.create({
          kind: 'pipeline',
          root: null,
          items: [
            { path: show('ep2.mkv'), trackIds: [3] },
            { path: show('ep1.mkv'), subtitle: { path: subtitle } }
          ],
          presetId: 'p-test'
        })
      ).rejects.toMatchObject({
        code: 'INVALID_INPUT',
        message: expect.stringContaining(`item 1: subtitle: ${reason}`)
      })
    }
    // Outra pasta (a legenda de `show/` com o vídeo de `show/S02/`, e uma pasta alheia ao lote).
    await expect(
      svc.create({
        kind: 'pipeline',
        root: null,
        items: [{ path: show('S02', 'ep1.mkv'), subtitle: { path: show('ep1.en.srt') } }],
        presetId: 'p-test'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('item 0: subtitle: outside-video-folder')
    })
    writeFileSync(join(out, 'other.en.srt'), srt)
    await refused(join(out, 'other.en.srt'), 'outside-video-folder')
    await refused('ep1.en.srt', 'relative')
    await refused(show('missing.en.srt'), 'not-found')
    // A pasta certa, mas não é legenda: a extensão decide (`validateInputFile`).
    await expect(
      svc.create({
        kind: 'pipeline',
        root: null,
        items: [{ path: show('ep1.mkv'), subtitle: { path: show('ep1.txt') } }],
        presetId: 'p-test'
      })
    ).rejects.toMatchObject({
      code: 'INVALID_INPUT',
      message: expect.stringContaining('item 0: subtitle: extension')
    })
    expect(await svc.list()).toEqual([])
    expect(runs).toHaveLength(0)
  })
})

describe('BatchService: estado agregado, cancel e remove', () => {
  it('cancel cancela enfileirados e o que roda; remove só quando tudo terminou', async () => {
    const b = await svc.create({
      kind: 'extract',
      root: null,
      items: ['ep1.mkv', 'ep2.mkv'].map((f) => ({ path: join(root, 'show', f), trackIds: [2] }))
    })
    await until(() => runs.length === 1)
    await expect(svc.remove(b.id)).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
    const c = await svc.cancel(b.id)
    expect(c).toMatchObject({ state: 'finished', counts: { cancelled: 2 } })
    expect(runs).toHaveLength(1) // o 2º nunca começou
    await svc.remove(b.id)
    await expect(svc.get(b.id)).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })
    expect(await jobs.list()).toEqual([])
  })

  it('preflight do batch: soma das estimativas em espera; confirm confirma todos', async () => {
    const b = await svc.create({
      kind: 'pipeline',
      root: null,
      items: ['ep1.mkv', 'ep2.mkv'].map((f) => ({ path: join(root, 'show', f), trackIds: [3] })),
      presetId: 'p-test'
    })
    const est = (high: number): NonNullable<JobResult['preflight']> => ({
      model: { id: 'a/b', pricing: { prompt: 0, completion: 0 }, catalogFetchedAt: null },
      approximate: false,
      lines: { total: 10, cached: 2, toTranslate: 8, copies: 0, chunks: 1 },
      tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
      cost: { low: high / 2, high },
      decision: 'needs-confirmation' as const
    })
    for (const high of [0.1, 0.3]) {
      await until(() => runs.length >= (high === 0.1 ? 1 : 2))
      const r = runs.at(-1)!
      await r.hooks.onArtifacts({ preflight: { estimate: est(high), coverage: {} as never } })
      r.resolve({
        status: 'awaiting-confirmation',
        result: { outputs: [], warnings: [], preflight: est(high) }
      })
    }
    await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
    const got = await svc.get(b.id)
    expect(got.state).toBe('active')
    expect(got.preflight).toEqual({
      awaiting: 2,
      toTranslate: 16,
      repeated: 0,
      cost: { low: 0.2, high: 0.4 },
      approximate: false
    })

    const c = await svc.confirm(b.id)
    expect(c.counts.queued).toBe(2)
    expect(c.preflight).toBeUndefined()
  })

  it('retryFailed põe de volta na fila só os que falharam, no mesmo lote', async () => {
    const b = await svc.create({
      kind: 'extract',
      root: null,
      items: ['ep1.mkv', 'ep2.mkv', 'S02/ep1.mkv'].map((f) => ({
        path: join(root, 'show', f),
        trackIds: [2]
      }))
    })
    const ids = (await svc.jobs(b.id)).map((j) => j.id)
    const status = async (): Promise<Record<string, string>> =>
      Object.fromEntries((await svc.jobs(b.id)).map((j) => [j.id, j.status]))
    await until(() => runs.length === 1)
    // Nada falhou ainda: não muda nada.
    const untouched = await status()
    await svc.retryFailed(b.id)
    expect(await status()).toEqual(untouched)
    runs[0].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })
    await until(() => runs.length === 2)
    runs[1].reject(
      new StepFailure('extract', new AppError('MEDIA_TOOL_FAILED', 'x'), {
        outputs: [],
        warnings: []
      })
    )
    await until(() => runs.length === 3)
    await jobs.cancel((await svc.jobs(b.id)).find((j) => j.status === 'running')!.id)
    await until(async () => (await svc.get(b.id)).state === 'finished')
    const before = await status()
    const failedId = ids.find((id) => before[id] === 'failed')!
    expect(Object.values(before).sort()).toEqual(['cancelled', 'completed', 'failed'])

    const after = await svc.retryFailed(b.id)
    expect(after.id).toBe(b.id)
    expect(after.state).toBe('active')
    await until(() => runs.length === 4)
    const now = await status()
    expect(now[failedId]).toBe('running')
    expect(ids.filter((id) => id !== failedId).map((id) => now[id])).toEqual(
      ids.filter((id) => id !== failedId).map((id) => before[id])
    )
    expect((await jobs.get(failedId)).attempt).toBe(2)
    // O lote não foi recriado: mesmos jobs, mesmo id.
    expect((await svc.list()).map((x) => x.id)).toEqual([b.id])
    expect((await svc.jobs(b.id)).map((j) => j.id).sort()).toEqual([...ids].sort())
  })

  it('retryFailed de lote inexistente é BATCH_NOT_FOUND', async () => {
    await expect(svc.retryFailed('nope')).rejects.toMatchObject({ code: 'BATCH_NOT_FOUND' })
  })

  describe('limite aplicado ao total', () => {
    const est = (high: number, extra: object = {}): NonNullable<JobResult['preflight']> => ({
      model: { id: 'a/b', pricing: { prompt: 0, completion: 0 }, catalogFetchedAt: null },
      approximate: false,
      lines: { total: 10, cached: 2, toTranslate: 8, copies: 0, chunks: 1 },
      tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
      cost: { low: high / 2, high },
      decision: 'needs-confirmation' as const,
      ...extra
    })
    const withLimit = (limit: number): BatchService =>
      new BatchService({
        batches: new BatchRepository(t.db),
        jobs,
        mkv: { probe: probe as unknown as BatchServiceDeps['mkv']['probe'] },
        presets: testPresetSource([TEST_PRESET]),
        preferredSourceLangs: async () => ['en'],
        autoConfirmBelowUsd: () => limit,
        newId: () => 'batch-l'
      })
    const create = (s: BatchService): ReturnType<BatchService['create']> =>
      s.create({
        kind: 'pipeline',
        root: null,
        items: ['ep1.mkv', 'ep2.mkv'].map((f) => ({ path: join(root, 'show', f), trackIds: [3] })),
        presetId: 'p-test'
      })
    const pause = async (n: number, e: NonNullable<JobResult['preflight']>): Promise<void> => {
      await until(() => runs.length >= n)
      const r = runs[n - 1]
      await r.hooks.onArtifacts({ preflight: { estimate: e, coverage: {} as never } })
      r.resolve({
        status: 'awaiting-confirmation',
        result: { outputs: [], warnings: [], preflight: e }
      })
    }

    it('os jobs do lote deixam a decisão do custo para o total', async () => {
      await create(withLimit(1))
      await until(() => runs.length === 1)
      expect(runs[0].spec).toMatchObject({
        confirmBeforeTranslate: true,
        deferConfirmToBatch: true
      })
    })

    it('total abaixo do limite: o lote segue sozinho, só depois de todos estimados', async () => {
      const s = withLimit(1)
      const b = await create(s)
      await pause(1, est(0.3))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 1)
      await s.settleTotal((await svc.jobs(b.id))[0].id)
      // O 2º arquivo ainda não tem estimativa: nada é confirmado.
      expect((await svc.get(b.id)).counts['awaiting-confirmation']).toBe(1)
      await pause(2, est(0.3))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      await s.settleTotal((await svc.jobs(b.id))[1].id)
      expect((await svc.get(b.id)).counts.queued).toBe(2)
    })

    it('cada arquivo abaixo do limite, mas o total acima: espera o usuário', async () => {
      const s = withLimit(0.5)
      const b = await create(s)
      await pause(1, est(0.3))
      await pause(2, est(0.3))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      await s.settleTotal((await svc.jobs(b.id))[1].id)
      expect((await svc.get(b.id)).counts['awaiting-confirmation']).toBe(2)
      // Uma nova estimativa pedida depois não é confirmada sozinha.
      await s.settleTotal((await svc.jobs(b.id))[0].id)
      expect((await svc.get(b.id)).counts['awaiting-confirmation']).toBe(2)
    })

    it('custo zero segue sozinho com o limite padrão (0)', async () => {
      const s = withLimit(0)
      const b = await create(s)
      await pause(1, est(0))
      await pause(2, est(0))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      await s.settleTotal((await svc.jobs(b.id))[1].id)
      expect((await svc.get(b.id)).counts.queued).toBe(2)
    })

    it('fala repetida entre arquivos conta uma vez no total e no limite', async () => {
      const s = withLimit(0.5)
      const b = await create(s)
      const keys = (from: number): object => ({
        group: 'g',
        hashes: Array.from({ length: 8 }, (_, i) => `h${from + i}`),
        tokens: Array.from({ length: 8 }, () => 5)
      })
      const pauseWith = async (n: number, from: number): Promise<void> => {
        await until(() => runs.length >= n)
        const e = est(0.3)
        await runs[n - 1].hooks.onArtifacts({
          preflight: { estimate: e, coverage: {} as never, repeats: keys(from) as never }
        })
        runs[n - 1].resolve({
          status: 'awaiting-confirmation',
          result: { outputs: [], warnings: [], preflight: e }
        })
      }
      await pauseWith(1, 0)
      // 6 das 8 falas do 2º já vão à IA no 1º: 0,3 + 0,3 × 2/8 = 0,375, abaixo do limite.
      await pauseWith(2, 2)
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      const total = (await s.get(b.id)).preflight!
      expect(total).toMatchObject({ awaiting: 2, toTranslate: 10, repeated: 6 })
      expect(total.cost!.high).toBeCloseTo(0.375)
      await s.settleTotal((await svc.jobs(b.id))[1].id)
      expect((await svc.get(b.id)).counts.queued).toBe(2)
    })

    it('cota free curta: o usuário confirma mesmo com custo zero', async () => {
      const s = withLimit(1)
      const b = await create(s)
      const short = { freeQuota: { used: 0, limit: 50, requests: 80, remaining: 5, enough: false } }
      await pause(1, est(0, short as never))
      await pause(2, est(0))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      await s.settleTotal((await svc.jobs(b.id))[1].id)
      expect((await svc.get(b.id)).counts['awaiting-confirmation']).toBe(2)
    })

    it('dois jobs pausando no mesmo tick: confirmMany roda uma vez', async () => {
      const s = withLimit(1)
      const b = await create(s)
      await pause(1, est(0.3))
      await pause(2, est(0.3))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      const confirmMany = vi.spyOn(jobs, 'confirmMany')
      const [a, c] = await svc.jobs(b.id)
      await Promise.all([s.settleTotal(a.id), s.settleTotal(c.id), s.settleTotal(a.id)])
      expect(confirmMany).toHaveBeenCalledTimes(1)
      expect((await svc.get(b.id)).counts.queued).toBe(2)
    })

    it('decisão persistida: após reiniciar, uma nova estimativa não confirma sozinha', async () => {
      const b = await create(withLimit(0.5))
      await pause(1, est(0.3))
      await pause(2, est(0.3))
      await until(async () => (await svc.get(b.id)).counts['awaiting-confirmation'] === 2)
      // Total acima do limite: fica para o usuário, e a decisão é gravada no lote.
      await withLimit(0.5).settleTotal((await svc.jobs(b.id))[1].id)
      expect((await new BatchRepository(t.db).get(b.id))!.options.totalDecided).toBe(true)
      // App reiniciado (novo serviço, sem memória) e limite maior: nada é confirmado.
      const confirmMany = vi.spyOn(jobs, 'confirmMany')
      await withLimit(10).settleTotal((await svc.jobs(b.id))[0].id)
      expect(confirmMany).not.toHaveBeenCalled()
      expect((await svc.get(b.id)).counts['awaiting-confirmation']).toBe(2)
    })
  })

  it('confirmBeforeTranslate repassado aos jobs', async () => {
    await svc.create({
      kind: 'pipeline',
      root: null,
      items: [{ path: join(root, 'show', 'ep1.mkv'), trackIds: [3] }],
      presetId: 'p-test',
      confirmBeforeTranslate: false
    })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({ confirmBeforeTranslate: false })
  })

  it("memory 'skip' vale para todos os jobs do batch", async () => {
    const batch = await svc.create({
      kind: 'pipeline',
      root: null,
      items: [
        { path: join(root, 'show', 'ep1.mkv'), trackIds: [3] },
        { path: join(root, 'show', 'ep2.mkv'), trackIds: [3] }
      ],
      presetId: 'p-test',
      confirmBeforeTranslate: false,
      memory: 'skip'
    })
    await until(() => runs.length >= 1)
    expect(runs[0].spec).toMatchObject({ memory: 'skip' })
    expect((await svc.jobs(batch.id)).map((j) => j.memory)).toEqual(['skip', 'skip'])
  })
})

describe('BatchService: obras (groups)', () => {
  const lookup = vi.fn(
    async (
      ref: { id: number; kind: 'movie' | 'series' },
      ep: { season?: number; episode?: number }
    ) => ({
      details: {
        provider: 'tmdb' as const,
        id: ref.id,
        kind: ref.kind,
        title: `T${ref.id}`,
        genres: [],
        synopsis: 's'
      },
      episode:
        ep.season !== undefined && ep.episode !== undefined
          ? { season: ep.season, episode: ep.episode, title: `E${ep.episode}` }
          : null
    })
  )
  const withGroups = (): BatchService =>
    new BatchService({
      batches: new BatchRepository(t.db),
      jobs,
      mkv: { probe: probe as unknown as BatchServiceDeps['mkv']['probe'] },
      presets: testPresetSource([TEST_PRESET, { ...TEST_PRESET, id: 'p-two', name: 'Two' }]),
      media: { lookup },
      preferredSourceLangs: async () => ['en'],
      newId: () => 'batch-g'
    })

  it('cada obra substitui os padrões do batch; mídia e episódio só vêm da obra', async () => {
    const created = await withGroups().create({
      kind: 'pipeline',
      root: null,
      presetId: 'p-test',
      model: 'base/model',
      notes: 'batch notes',
      groups: [
        { name: 'Show', media: { provider: 'tmdb', id: 7, kind: 'series' } },
        { name: 'Other', presetId: 'p-two', model: 'g/model', targetLang: 'es', notes: 'own' }
      ],
      items: [
        { path: join(root, 'show', 'ep1.mkv'), trackIds: [3], group: 0, season: 1, episode: 1 },
        { path: join(root, 'show', 'ep2.mkv'), trackIds: [3], group: 1, season: 1, episode: 2 },
        { path: join(root, 'show', 'S02', 'ep1.mkv'), trackIds: [3] }
      ]
    })
    // Só as obras do TMDB dão nome ao batch.
    expect(created.works).toEqual(['Show'])
    const specs = (await jobs.list()).map((j) => j.source)
    expect(specs).toHaveLength(3)
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({
      preset: { id: 'p-test', model: 'base/model' },
      targetLang: 'pt-BR',
      notes: 'batch notes',
      media: { details: { id: 7 }, episode: { season: 1, episode: 1 } }
    })
    expect(lookup).toHaveBeenCalledTimes(1)
    runs[0].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({
      preset: { id: 'p-two', model: 'g/model' },
      targetLang: 'es',
      notes: 'own'
    })
    expect(runs[1].spec).not.toHaveProperty('media')
    runs[1].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })
    await until(() => runs.length === 3)
    expect(runs[2].spec).toMatchObject({ preset: { id: 'p-test' }, notes: 'batch notes' })
    expect(runs[2].spec).not.toHaveProperty('media')
  })

  it('obra inexistente, obras num extract ou item inválido: nada é criado, erro do primeiro item', async () => {
    const svcG = withGroups()
    await expect(
      svcG.create({
        kind: 'translate',
        root: null,
        groups: [{}],
        items: [{ path: join(root, 'show', 'ep1.en.srt'), group: 1 }]
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(
      svcG.create({
        kind: 'extract',
        root: null,
        groups: [{}],
        items: [{ path: join(root, 'show', 'ep1.mkv'), trackIds: [2] }]
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(
      svcG.create({
        kind: 'pipeline',
        root: null,
        presetId: 'p-test',
        items: [
          { path: join(root, 'show', 'ep1.mkv'), trackIds: [3] },
          { path: join(root, 'show', 'missing.mkv'), trackIds: [3] },
          { path: join(root, 'show', 'ep2.mkv'), trackIds: [] }
        ]
      })
    ).rejects.toThrow(/^item 1:/)
    expect(await jobs.list()).toEqual([])
  })
})

describe('BatchService: mux', () => {
  const show = (...p: string[]): string => join(root, 'show', ...p)
  const sub = (path: string, language = 'en'): { path: string; language: string } => ({
    path,
    language
  })

  it('plan: pasta com MKVs e legendas pareados; sem probe; sobras listadas', async () => {
    writeFileSync(show('ep2.pt-BR.srt'), 'x')
    writeFileSync(show('orphan.en.srt'), 'x')
    const plan = await svc.plan({ kind: 'mux', source: { type: 'folder', path: show() } })
    expect(plan).toMatchObject({ kind: 'mux', root: show(), rejected: [], truncated: false })
    expect(
      plan.items.map((i) => [
        i.video.relPath,
        i.subtitles.map((s) => [s.relPath, s.language, s.matchedBy])
      ])
    ).toEqual([
      ['ep1.mkv', [['ep1.en.srt', 'en', 'name']]],
      ['ep2.mkv', [['ep2.pt-BR.srt', 'pt-BR', 'name']]]
    ])
    expect(plan.unmatchedVideos.map((v) => v.relPath)).toEqual(['broken.mkv'])
    expect(plan.unmatchedSubtitles.map((s) => s.relPath)).toEqual(['orphan.en.srt'])
    expect(probe).not.toHaveBeenCalled()
  })

  it('plan: arquivos avulsos; extensão inválida vai em rejected', async () => {
    writeFileSync(show('notes.txt'), 'x')
    const plan = await svc.plan({
      kind: 'mux',
      source: { type: 'files', paths: [show('ep1.mkv'), show('ep1.en.srt'), show('notes.txt')] }
    })
    expect(plan.root).toBeNull()
    expect(plan.items).toHaveLength(1)
    expect(plan.rejected).toEqual([{ path: show('notes.txt'), reason: 'extension' }])
  })

  it('create: um job mux por MKV, opções do batch, FIFO, `und` aceito, saída ao lado', async () => {
    const b = await svc.create({
      kind: 'mux',
      root: join(root, 'show'),
      items: [
        {
          video: show('ep1.mkv'),
          subtitles: [sub(show('ep1.en.srt')), sub(show('ep1.en.srt'), 'und')]
        },
        {
          video: show('S02', 'ep1.mkv'),
          subtitles: [{ ...sub(show('ep1.en.srt'), 'pt-BR'), name: 'PT', default: true }]
        }
      ],
      options: { keepOriginalSubtitles: false, setDefault: false }
    })
    expect(b).toMatchObject({ kind: 'mux', total: 2, state: 'active', name: 'show' })
    await until(() => runs.length === 1)
    expect(runs[0].spec).toMatchObject({
      kind: 'mux',
      outputDir: join(root, 'show'),
      keepOriginalSubtitles: false,
      setDefault: false,
      subtitles: [
        { language: 'en', default: false },
        { language: 'und', default: false }
      ]
    })
    runs[0].resolve({ status: 'completed', result: { outputs: [], warnings: [] } })
    await until(() => runs.length === 2)
    expect(runs[1].spec).toMatchObject({
      outputDir: join(root, 'show', 'S02'),
      subtitles: [{ language: 'pt-BR', name: 'PT', default: true }]
    })
  })

  it('create: um item inválido recusa o batch inteiro com "item N"', async () => {
    const good = { video: show('ep1.mkv'), subtitles: [sub(show('ep1.en.srt'))] }
    await expect(
      svc.create({
        kind: 'mux',
        root: null,
        items: [good, { video: show('ep2.mkv'), subtitles: [sub(show('missing.srt'))] }]
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringMatching(/^item 1: /) })
    await expect(
      svc.create({
        kind: 'mux',
        root: null,
        items: [good, { video: show('ep2.mkv'), subtitles: [sub(show('ep1.en.srt'), 'xx_??')] }]
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringMatching(/^item 1: /) })
    await expect(
      svc.create({ kind: 'mux', root: null, items: [good, { ...good }] })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', message: expect.stringMatching(/^item 1: /) })
    expect(await svc.list()).toEqual([])
    expect(await jobs.list()).toEqual([])
  })

  it('groups em batch mux e itens do formato errado são INVALID_INPUT', async () => {
    const item = { video: show('ep1.mkv'), subtitles: [sub(show('ep1.en.srt'))] }
    await expect(
      svc.create({ kind: 'mux', root: null, items: [item], groups: [{ name: 'x' }] })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(
      svc.create({ kind: 'mux', root: null, items: [{ path: show('ep1.mkv') }] })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(svc.create({ kind: 'extract', root: null, items: [item] })).rejects.toMatchObject({
      code: 'INVALID_INPUT'
    })
    await expect(
      svc.create({ kind: 'mux', root: null, items: [{ video: show('ep1.mkv'), subtitles: [] }] })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(await svc.list()).toEqual([])
  })

  it('cancelar e remover como nos outros kinds', async () => {
    const b = await svc.create({
      kind: 'mux',
      root: null,
      items: [
        { video: show('ep1.mkv'), subtitles: [sub(show('ep1.en.srt'))] },
        { video: show('ep2.mkv'), subtitles: [sub(show('ep1.en.srt'))] }
      ]
    })
    await until(() => runs.length === 1)
    const c = await svc.cancel(b.id)
    expect(c.counts).toEqual({ cancelled: 2 })
    await until(async () => (await svc.get(b.id)).state === 'finished')
    await svc.remove(b.id)
    expect(await svc.list()).toEqual([])
  })
})

describe('BatchService: lote grande (> 200 jobs) e projeção do total', () => {
  const N = 250
  const est = (high: number): NonNullable<JobResult['preflight']> => ({
    model: { id: 'a/b', pricing: { prompt: 0, completion: 0 }, catalogFetchedAt: null },
    approximate: false,
    lines: { total: 10, cached: 2, toTranslate: 8, copies: 0, chunks: 1 },
    tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
    cost: { low: high / 2, high },
    decision: 'needs-confirmation' as const
  })

  /** Lote com N jobs já estimados, mais antigo que 210 jobs avulsos (fora de `jobs:list`). */
  async function seed(id: string): Promise<void> {
    const repo = new JobRepository(t.db)
    await new BatchRepository(t.db).insertWithJobs(
      { id, name: 'big', kind: 'translate', root: null, options: {} },
      Array.from({ length: N }, (_, i) => ({
        id: `${id}-j${i}`,
        kind: 'extract' as const,
        spec: { kind: 'extract', source: `/v/ep${i}.mkv`, trackIds: [2] },
        status: 'queued' as const
      }))
    )
    for (let i = 0; i < N; i++)
      await repo.update(`${id}-j${i}`, {
        status: 'awaiting-confirmation',
        result: { outputs: [], warnings: [], preflight: est(0.01) },
        artifacts: { preflight: { estimate: est(0.01), coverage: {} } }
      })
    // `insertWithJobs` espaça o lote em 1 ms por job: os avulsos vêm depois do último.
    const later = new JobRepository(t.db, () => Date.now() + N + 1000)
    for (let i = 0; i < 210; i++)
      await later.insert({
        id: `solo-${id}-${i}`,
        kind: 'extract',
        spec: { kind: 'extract', source: `/v/solo${i}.mkv`, trackIds: [2] },
        status: 'completed'
      })
  }

  it('batches:jobs, get/list e confirm enxergam todos os jobs; nenhum fica aguardando', async () => {
    await seed('big')
    expect((await jobs.list()).some((j) => j.batchId === 'big')).toBe(false)
    expect(await svc.jobs('big')).toHaveLength(N)

    const preflight = vi.spyOn(jobs, 'preflight')
    const projection = vi.spyOn(jobs, 'awaitingPreflights')
    const [listed] = await svc.list()
    expect(listed.preflight).toMatchObject({ awaiting: N, toTranslate: 8 * N })
    expect(listed.preflight!.cost!.high).toBeCloseTo(0.01 * N)
    // Sem N+1: uma projeção para a listagem inteira, nenhum artefato lido job a job.
    expect(projection).toHaveBeenCalledTimes(1)
    expect(preflight).not.toHaveBeenCalled()
    expect((await svc.get('big')).preflight).toEqual(listed.preflight)

    const c = await svc.confirm('big')
    expect(c.counts['awaiting-confirmation']).toBeUndefined()
    expect(c.preflight).toBeUndefined()
    expect((c.counts.queued ?? 0) + (c.counts.running ?? 0)).toBe(N)
  })

  it('settleTotal decide com todos os jobs do lote grande', async () => {
    await seed('big')
    const s = new BatchService({
      batches: new BatchRepository(t.db),
      jobs,
      mkv: { probe: probe as unknown as BatchServiceDeps['mkv']['probe'] },
      presets: testPresetSource([TEST_PRESET]),
      preferredSourceLangs: async () => ['en'],
      autoConfirmBelowUsd: () => 10
    })
    await s.settleTotal('big-j0')
    const counts = (await s.get('big')).counts
    expect(counts['awaiting-confirmation']).toBeUndefined()
    expect((counts.queued ?? 0) + (counts.running ?? 0)).toBe(N)
  })

  it('list: vários lotes numa só projeção; lote sem espera fica sem preflight', async () => {
    await seed('b-a')
    const b = await svc.create({
      kind: 'extract',
      root: null,
      items: [{ path: join(root, 'show', 'ep1.mkv'), trackIds: [2] }]
    })
    const projection = vi.spyOn(jobs, 'awaitingPreflights')
    const all = await svc.list()
    expect(projection).toHaveBeenCalledTimes(1)
    const byId = new Map(all.map((x) => [x.id, x]))
    expect(byId.get('b-a')!.preflight!.awaiting).toBe(N)
    expect(byId.get(b.id)!.preflight).toBeUndefined()
    expect(byId.get(b.id)!.total).toBe(1)
  })
})
