import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobManager } from '../jobs/job-manager'
import type { StartPreviewService } from '../preflight/start-preview'
import { jobOperations } from './jobs.operations'
import { invoker } from './test-utils'

describe('job operations: memory mode', () => {
  const jobs = { retry: vi.fn(), setMemory: vi.fn(), setModel: vi.fn(), create: vi.fn() }
  let ops: ReturnType<typeof invoker>
  const parse = (
    channel: 'jobs:create' | 'jobs:retry' | 'jobs:set-memory' | 'jobs:set-model',
    v: unknown
  ): { success: boolean } => ops.input(channel).safeParse(v)
  beforeEach(() => {
    for (const f of Object.values(jobs)) f.mockReset()
    ops = invoker(
      jobOperations({
        jobs: jobs as unknown as JobManager,
        startPreview: {} as unknown as StartPreviewService,
        opener: { showItemInFolder: vi.fn() }
      })
    )
  })

  it('jobs:create accepts memory on translate/pipeline and rejects unknown values', () => {
    const base = { kind: 'translate', source: '/a/b.srt' }
    expect(parse('jobs:create', { ...base, memory: 'skip' }).success).toBe(true)
    expect(parse('jobs:create', { ...base, memory: 'use' }).success).toBe(true)
    expect(parse('jobs:create', base).success).toBe(true)
    expect(parse('jobs:create', { ...base, memory: 'clear' }).success).toBe(false)
    expect(
      parse('jobs:create', { kind: 'pipeline', source: '/a/b.mkv', trackId: 2, memory: 'skip' })
        .success
    ).toBe(true)
  })

  it('jobs:retry keeps memory optional and forwards it', async () => {
    expect(parse('jobs:retry', { id: 'j1' }).success).toBe(true)
    expect(parse('jobs:retry', { id: 'j1', memory: 'skip' }).success).toBe(true)
    expect(parse('jobs:retry', { id: 'j1', memory: true }).success).toBe(false)
    await ops.invoke('jobs:retry', { id: 'j1' })
    await ops.invoke('jobs:retry', { id: 'j1', memory: 'skip' })
    expect(jobs.retry).toHaveBeenNthCalledWith(1, 'j1', undefined)
    expect(jobs.retry).toHaveBeenNthCalledWith(2, 'j1', 'skip')
  })

  it('jobs:set-memory requires a valid mode', async () => {
    expect(parse('jobs:set-memory', { id: 'j1', memory: 'use' }).success).toBe(true)
    expect(parse('jobs:set-memory', { id: 'j1' }).success).toBe(false)
    expect(parse('jobs:set-memory', { id: '', memory: 'skip' }).success).toBe(false)
    await ops.invoke('jobs:set-memory', { id: 'j1', memory: 'skip' })
    expect(jobs.setMemory).toHaveBeenCalledWith('j1', 'skip')
  })

  it('jobs:set-model requires a model id', async () => {
    expect(parse('jobs:set-model', { id: 'j1', model: 'a/b' }).success).toBe(true)
    expect(parse('jobs:set-model', { id: 'j1' }).success).toBe(false)
    expect(parse('jobs:set-model', { id: 'j1', model: '  ' }).success).toBe(false)
    expect(parse('jobs:set-model', { id: '', model: 'a/b' }).success).toBe(false)
    await ops.invoke('jobs:set-model', { id: 'j1', model: 'a/b' })
    expect(jobs.setModel).toHaveBeenCalledWith('j1', 'a/b')
  })
})

describe('jobs:reveal', () => {
  it('shows the outputs through the injected opener', async () => {
    const showItemInFolder = vi.fn()
    const ops = invoker(
      jobOperations({
        jobs: {
          get: async () => ({ result: { outputs: [import.meta.filename] } })
        } as unknown as JobManager,
        startPreview: {} as unknown as StartPreviewService,
        opener: { showItemInFolder }
      })
    )
    await expect(ops.invoke('jobs:reveal', { id: 'j1' })).resolves.toEqual({
      revealed: [import.meta.filename],
      missing: []
    })
    expect(showItemInFolder).toHaveBeenCalledWith(import.meta.filename)
  })
})
