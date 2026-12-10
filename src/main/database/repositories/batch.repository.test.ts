import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openTestDatabase } from '../test-db'
import { BatchRepository } from './batch.repository'
import { JobRepository, type NewJob } from './job.repository'

let t: Awaited<ReturnType<typeof openTestDatabase>>
let batches: BatchRepository
let jobs: JobRepository
beforeEach(async () => {
  t = await openTestDatabase()
  batches = new BatchRepository(t.db)
  jobs = new JobRepository(t.db)
})
afterEach(() => t.close())

const batch = { id: 'b1', name: 'Temporada 1', kind: 'pipeline' as const, root: '/v', options: {} }
const job = (id: string): NewJob => ({
  id,
  kind: 'pipeline' as const,
  spec: { source: `/v/${id}.mkv` },
  status: 'queued' as const
})

describe('BatchRepository', () => {
  it('inserts batch and jobs in a transaction and counts by status', async () => {
    await batches.insertWithJobs(batch, [job('a'), job('b')])
    await jobs.update('b', { status: 'completed' })
    expect(await batches.get('b1')).toMatchObject({ name: 'Temporada 1' })
    expect((await jobs.get('a'))!.batchId).toBe('b1')
    expect(await batches.counts('b1')).toEqual({ queued: 1, completed: 1 })
    expect((await batches.list()).map((b) => b.id)).toEqual(['b1'])
    expect((await batches.jobIds('b1')).sort()).toEqual(['a', 'b'])
  })

  it('rolls back both batch and jobs atomically if any job fails', async () => {
    await jobs.insert(job('dup'))
    await expect(batches.insertWithJobs(batch, [job('x'), job('dup')])).rejects.toThrow()
    expect(await batches.get('b1')).toBeNull()
    expect(await jobs.get('x')).toBeNull()
  })

  it('marks claimTotalDecision only once while preserving other options', async () => {
    await batches.insertWithJobs({ ...batch, options: { presetId: 'p' } }, [])
    const claims = await Promise.all([
      batches.claimTotalDecision('b1'),
      batches.claimTotalDecision('b1')
    ])
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(await batches.claimTotalDecision('b1')).toBe(false)
    expect(await batches.claimTotalDecision('nope')).toBe(false)
    expect((await batches.get('b1'))!.options).toEqual({ presetId: 'p', totalDecided: true })
  })

  it('deletes the batch row (jobs are removed by the service)', async () => {
    await batches.insertWithJobs(batch, [])
    await batches.delete('b1')
    expect(await batches.get('b1')).toBeNull()
  })

  it('fetches status counts for multiple batches in one query and omits empty batches', async () => {
    await batches.insertWithJobs(batch, [job('a'), job('b'), job('c')])
    await batches.insertWithJobs({ ...batch, id: 'b2' }, [job('d')])
    await batches.insertWithJobs({ ...batch, id: 'b3' }, [job('e')])
    await jobs.update('b', { status: 'completed' })
    await jobs.update('d', { status: 'awaiting-confirmation' })
    const got = await batches.countsMany(['b1', 'b2', 'nope'])
    expect(Object.fromEntries(got)).toEqual({
      b1: { queued: 2, completed: 1 },
      b2: { 'awaiting-confirmation': 1 }
    })
    expect((await batches.countsMany([])).size).toBe(0)
  })

  it('deletes only batches with no remaining jobs on deleteOrphans', async () => {
    await batches.insertWithJobs(batch, [job('a'), job('b')])
    await batches.insertWithJobs({ ...batch, id: 'b2' }, [job('c')])
    await jobs.deleteMany(['a'])
    expect(await batches.deleteOrphans()).toEqual([])
    await jobs.deleteMany(['b'])
    expect(await batches.deleteOrphans()).toEqual(['b1'])
    expect(await batches.get('b1')).toBeNull()
    expect(await batches.get('b2')).not.toBeNull()
    expect(await batches.deleteOrphans()).toEqual([])
  })

  it('keeps batches when jobs are archived: counts/list/jobIds only see active queue and deleteOrphans preserves them', async () => {
    await batches.insertWithJobs(batch, [job('a'), job('b')])
    await batches.insertWithJobs({ ...batch, id: 'b2' }, [job('c')])
    await jobs.update('a', { status: 'completed' })
    await jobs.update('c', { status: 'completed' })
    await jobs.archiveMany(
      [
        { id: 'a', artifacts: {} },
        { id: 'c', artifacts: {} }
      ],
      ['completed']
    )
    expect(await batches.counts('b1')).toEqual({ queued: 1 })
    expect(Object.fromEntries(await batches.countsMany(['b1', 'b2']))).toEqual({
      b1: { queued: 1 }
    })
    expect(await batches.jobIds('b1')).toEqual(['b'])
    // b2 only has archived jobs: omitted from list(), but the row and batch_id remain.
    expect((await batches.list()).map((b) => b.id)).toEqual(['b1'])
    expect(await batches.deleteOrphans()).toEqual([])
    expect(await batches.get('b2')).not.toBeNull()
    expect((await jobs.get('c'))!.batchId).toBe('b2')
    expect(await jobs.byBatch('b2')).toEqual([])
    // Only removed once the last referencing job row (history) is deleted.
    await jobs.deleteMany(['c'])
    expect(await batches.deleteOrphans()).toEqual(['b2'])
  })
})
