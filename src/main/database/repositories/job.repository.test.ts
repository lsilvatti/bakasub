import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestDatabase } from '../test-db'
import { batches } from '../schema'
import { JobRepository, type NewJob } from './job.repository'

let t: Awaited<ReturnType<typeof openTestDatabase>>
let now: number
let repo: JobRepository
beforeEach(async () => {
  t = await openTestDatabase()
  now = 1_000_000
  repo = new JobRepository(t.db, () => now)
})
afterEach(() => t.close())

const job = (id: string): NewJob => ({
  id,
  kind: 'translate',
  spec: { kind: 'translate', source: '/a.srt' },
  status: 'queued'
})

describe('JobRepository', () => {
  it('insert/get/list (mais recentes primeiro)', async () => {
    await repo.insert(job('a'))
    now += 10
    await repo.insert(job('b'))
    expect(await repo.get('a')).toMatchObject({ id: 'a', status: 'queued', attempt: 1, step: null })
    expect((await repo.list()).map((j) => j.id)).toEqual(['b', 'a'])
    expect(await repo.get('x')).toBeNull()
  })

  it('nextQueued em FIFO', async () => {
    await repo.insert(job('a'))
    now += 10
    await repo.insert(job('b'))
    expect((await repo.queued()).map((j) => j.id)).toEqual(['a', 'b'])
  })

  it('update parcial com updated_at', async () => {
    await repo.insert(job('a'))
    now += 5
    await repo.update('a', { status: 'running', step: 'translate', startedAt: new Date(now) })
    const j = (await repo.get('a'))!
    expect(j).toMatchObject({ status: 'running', step: 'translate' })
    expect(j.updatedAt.getTime()).toBe(now)
  })

  it('updateWhileRunning: só altera jobs em running', async () => {
    await repo.insert({ ...job('run'), status: 'running' })
    await repo.insert({ ...job('done'), status: 'completed' })
    await repo.insert(job('queued'))
    const progress = { step: 'translate' as const }
    for (const id of ['run', 'done', 'queued']) await repo.updateWhileRunning(id, { progress })
    expect((await repo.get('run'))!.progress).toEqual(progress)
    expect((await repo.get('done'))!.progress).toEqual({ step: null })
    expect((await repo.get('queued'))!.progress).toEqual({ step: null })
  })

  it('markInterrupted: só running vira interrupted', async () => {
    await repo.insert(job('a'))
    await repo.insert({ ...job('b'), status: 'running' })
    await repo.insert({ ...job('c'), status: 'completed' })
    expect(await repo.markInterrupted()).toBe(1)
    expect((await repo.get('b'))!.status).toBe('interrupted')
    expect((await repo.get('c'))!.status).toBe('completed')
  })

  it('delete', async () => {
    await repo.insert(job('a'))
    await repo.delete('a')
    expect(await repo.get('a')).toBeNull()
  })

  it('statsRows e listPage com paginação e filtro por status', async () => {
    await repo.insert({ ...job('j1'), status: 'completed' })
    now += 10
    await repo.insert({ ...job('j2'), status: 'failed' })
    now += 10
    await repo.insert({ ...job('j3'), status: 'completed' })
    now += 10
    await repo.insert({ ...job('j4'), status: 'queued' })

    const stats = await repo.statsRows()
    expect(stats).toHaveLength(4)
    expect(stats.map((s) => s.status).sort()).toEqual([
      'completed',
      'completed',
      'failed',
      'queued'
    ])

    const page1 = await repo.listPage({ limit: 2, offset: 0 })
    expect(page1.total).toBe(4)
    expect(page1.rows.map((r) => r.id)).toEqual(['j4', 'j3'])

    const page2 = await repo.listPage({ limit: 2, offset: 2 })
    expect(page2.total).toBe(4)
    expect(page2.rows.map((r) => r.id)).toEqual(['j2', 'j1'])

    const filtered = await repo.listPage({ limit: 10, offset: 0, status: 'completed' })
    expect(filtered.total).toBe(2)
    expect(filtered.rows.map((r) => r.id)).toEqual(['j3', 'j1'])
  })
})

describe('JobRepository: lotes', () => {
  const inBatch = (id: string, batchId: string): NewJob => ({ ...job(id), batchId })

  it('byBatch: todos os jobs do lote, sem o teto de list(), mais recentes primeiro', async () => {
    await t.db.insert(batches).values({
      id: 'b1',
      name: '',
      kind: 'translate',
      root: null,
      options: {},
      createdAt: new Date(now)
    })
    for (let i = 0; i < 250; i++) {
      await repo.insert(inBatch(`j${String(i).padStart(3, '0')}`, 'b1'))
      now += 1
    }
    // Mais de 200 jobs avulsos mais novos: o lote fica fora de `list()`.
    for (let i = 0; i < 210; i++) {
      await repo.insert(job(`x${i}`))
      now += 1
    }
    expect((await repo.list()).some((j) => j.batchId === 'b1')).toBe(false)
    const rows = await repo.byBatch('b1')
    expect(rows).toHaveLength(250)
    expect(rows[0].id).toBe('j249')
    expect(rows.at(-1)!.id).toBe('j000')
  })

  it('warmupRowsByBatch: mesma ordem de byBatch, com só os marcadores de artefatos que o aquecimento lê', async () => {
    await t.db.insert(batches).values({
      id: 'b1',
      name: '',
      kind: 'translate',
      root: null,
      options: {},
      createdAt: new Date(now)
    })
    const bulky = { preflight: { coverage: { big: 'x'.repeat(1000) } } }
    await repo.insert(inBatch('j1', 'b1'))
    now += 1
    await repo.insert(inBatch('j2', 'b1'))
    now += 1
    await repo.insert(inBatch('j3', 'b1'))
    now += 1
    await repo.insert(job('x1'))
    await repo.update('j1', { artifacts: { ...bulky, translate: { file: {} } } })
    await repo.update('j2', { artifacts: { patch: { cueIds: [1] } } })
    await repo.update('j3', { artifacts: { ...bulky, translate: null } })
    const rows = await repo.warmupRowsByBatch('b1')
    expect(rows.map((r) => r.id)).toEqual((await repo.byBatch('b1')).map((r) => r.id))
    expect(rows.map((r) => r.artifacts)).toEqual([{}, { patch: true }, { translate: true }])
    expect(rows[0]).toMatchObject({ batchId: 'b1', status: 'queued' })
    expect(rows[0].spec).toBeDefined()
    expect(rows[0].createdAt).toBeInstanceOf(Date)
    expect(await repo.warmupRowsByBatch('vazio')).toEqual([])
  })

  it('awaitingPreflights: só os que aguardam, dos lotes pedidos, com estimativa e repeats', async () => {
    for (const id of ['b1', 'b2', 'b3'])
      await t.db.insert(batches).values({
        id,
        name: '',
        kind: 'translate',
        root: null,
        options: {},
        createdAt: new Date(now)
      })
    const estimate = { cost: { low: 1, high: 2 } }
    const repeats = { group: 'g', hashes: ['h1'], tokens: [3] }
    await repo.insert(inBatch('a', 'b1'))
    await repo.update('a', {
      status: 'awaiting-confirmation',
      result: { outputs: [], warnings: [], preflight: estimate as never },
      artifacts: { preflight: { estimate, coverage: { big: 'x' }, repeats } }
    })
    now += 1
    // Aguardando sem estimativa gravada: conta em `awaiting`, sem dados.
    await repo.insert(inBatch('b', 'b2'))
    await repo.update('b', { status: 'awaiting-confirmation' })
    await repo.insert(inBatch('c', 'b1'))
    await repo.insert(inBatch('d', 'b3'))
    await repo.update('d', { status: 'awaiting-confirmation' })

    const rows = await repo.awaitingPreflights(['b1', 'b2'])
    expect(rows).toEqual([
      { id: 'b', batchId: 'b2', estimate: null, repeats: null },
      { id: 'a', batchId: 'b1', estimate, repeats }
    ])
    expect(await repo.awaitingPreflights([])).toEqual([])
  })

  it('specsByStatus devolve só o spec dos status pedidos', async () => {
    await repo.insert(job('a'))
    await repo.insert({
      ...job('b'),
      status: 'failed',
      spec: { kind: 'translate', source: '/b.srt' }
    })
    await repo.insert({ ...job('c'), status: 'completed' })
    expect(await repo.specsByStatus(['queued', 'failed'])).toEqual(
      expect.arrayContaining([
        { kind: 'translate', source: '/a.srt' },
        { kind: 'translate', source: '/b.srt' }
      ])
    )
    expect(await repo.specsByStatus(['queued', 'failed'])).toHaveLength(2)
    expect(await repo.specsByStatus([])).toEqual([])
  })

  describe('arquivar', () => {
    const terminal = [
      'completed',
      'completed-with-warnings',
      'failed',
      'cancelled',
      'interrupted'
    ] as const

    it('archiveMany grava archived_at e os artefatos podados, só em terminais não arquivados', async () => {
      await repo.insert({ ...job('done'), status: 'completed' })
      await repo.insert(job('queued'))
      now += 5
      expect(
        await repo.archiveMany(
          [
            { id: 'done', artifacts: { preflight: { coverage: 1 } } },
            { id: 'queued', artifacts: {} }
          ],
          terminal
        )
      ).toEqual(['done'])
      expect(await repo.get('done')).toMatchObject({
        artifacts: { preflight: { coverage: 1 } },
        archivedAt: new Date(now),
        updatedAt: new Date(now)
      })
      expect((await repo.get('queued'))!.archivedAt).toBeNull()
      // Já arquivado: não regrava.
      now += 5
      expect(await repo.archiveMany([{ id: 'done', artifacts: {} }], terminal)).toEqual([])
      expect((await repo.get('done'))!.archivedAt).toEqual(new Date(now - 5))
      expect(await repo.archiveMany([], terminal)).toEqual([])
    })

    it('a Fila (list, byBatch, idsByStatus, specsByStatus) não traz arquivados; get e stats trazem', async () => {
      await repo.insert({ ...job('a'), status: 'completed' })
      now += 10
      await repo.insert({ ...job('b'), status: 'completed' })
      await repo.archiveMany([{ id: 'a', artifacts: {} }], terminal)
      expect((await repo.list()).map((j) => j.id)).toEqual(['b'])
      expect(await repo.idsByStatus(['completed'])).toEqual(['b'])
      expect(await repo.specsByStatus(['completed'])).toHaveLength(1)
      expect((await repo.get('a'))!.archivedAt).not.toBeNull()
      expect(await repo.statsRows()).toHaveLength(2)
      expect((await repo.rowsByIds(['a', 'b'])).map((j) => j.id).sort()).toEqual(['a', 'b'])
      expect(await repo.rowsByIds([])).toEqual([])
    })

    it('listPage esconde os arquivados, salvo includeArchived', async () => {
      await repo.insert({ ...job('a'), status: 'completed' })
      now += 10
      await repo.insert({ ...job('b'), status: 'completed' })
      await repo.archiveMany([{ id: 'a', artifacts: {} }], terminal)
      expect(await repo.listPage({ limit: 10, offset: 0 })).toMatchObject({ total: 1 })
      const all = await repo.listPage({ limit: 10, offset: 0, includeArchived: true })
      expect(all.rows.map((j) => j.id)).toEqual(['b', 'a'])
      expect(all.total).toBe(2)
    })

    it('o índice de listagem existe uma única vez (archived_at, created_at)', async () => {
      const res = await t.client.execute("select name from pragma_index_list('jobs')")
      const names = res.rows.map((r) => String(r.name))
      expect(names).toContain('jobs_archived_created_idx')
      const cols = await t.client.execute(
        "select name from pragma_index_info('jobs_archived_created_idx')"
      )
      expect(cols.rows.map((r) => String(r.name))).toEqual(['archived_at', 'created_at'])
      expect(names.filter((n) => n.includes('archived'))).toHaveLength(1)
    })
  })
})
