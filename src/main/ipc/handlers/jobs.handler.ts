import { shell } from 'electron'
import { z } from 'zod'
import type { JobManager } from '../../jobs/job-manager'
import type { StartPreviewService } from '../../preflight/start-preview'
import { revealOutputs } from '../../jobs/reveal-outputs'
import { JobCreateRequestSchema, jobMemoryModeSchema, modelIdSchema } from '../../jobs/job-spec'
import { createHandler } from '../create-handler'

const byId = z.object({ id: z.string().min(1).max(64) })

export function registerJobHandlers(deps: {
  jobs: JobManager
  startPreview: StartPreviewService
}): void {
  createHandler('jobs:create', {
    input: JobCreateRequestSchema,
    handle: (request) => deps.jobs.create(request)
  })
  createHandler('jobs:start-preview', {
    input: JobCreateRequestSchema,
    handle: (request) => deps.startPreview.preview(request)
  })
  createHandler('jobs:list', { handle: () => deps.jobs.list() })
  createHandler('jobs:get', { input: byId, handle: ({ id }) => deps.jobs.get(id) })
  createHandler('jobs:cancel', { input: byId, handle: ({ id }) => deps.jobs.cancel(id) })
  createHandler('jobs:retry', {
    input: byId.extend({ memory: jobMemoryModeSchema.optional() }),
    handle: ({ id, memory }) => deps.jobs.retry(id, memory)
  })
  createHandler('jobs:retry-lines', {
    input: byId.extend({ model: modelIdSchema.optional() }),
    handle: ({ id, model }) => deps.jobs.retryLines(id, model)
  })
  createHandler('jobs:retranslate', { input: byId, handle: ({ id }) => deps.jobs.retranslate(id) })
  createHandler('jobs:set-memory', {
    input: byId.extend({ memory: jobMemoryModeSchema }),
    handle: ({ id, memory }) => deps.jobs.setMemory(id, memory)
  })
  createHandler('jobs:set-model', {
    input: byId.extend({ model: modelIdSchema }),
    handle: ({ id, model }) => deps.jobs.setModel(id, model)
  })
  createHandler('jobs:confirm', { input: byId, handle: ({ id }) => deps.jobs.confirm(id) })
  createHandler('jobs:dismiss-consistency', {
    input: byId,
    handle: ({ id }) => deps.jobs.dismissConsistency(id)
  })
  createHandler('jobs:reveal', {
    input: byId,
    handle: async ({ id }) =>
      revealOutputs((await deps.jobs.get(id)).result?.outputs ?? [], {
        show: (p) => shell.showItemInFolder(p)
      })
  })
  createHandler('jobs:preflight', {
    input: byId,
    handle: async ({ id }) => (await deps.jobs.preflight(id)) ?? null
  })
  createHandler('jobs:remove', {
    input: byId,
    handle: async ({ id }) => {
      await deps.jobs.remove(id)
      return { removed: true as const }
    }
  })
  createHandler('jobs:clear-completed', {
    handle: async () => ({ removed: await deps.jobs.clearFinished() })
  })
}
