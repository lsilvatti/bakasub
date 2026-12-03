import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestDatabase } from '../test-db'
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
