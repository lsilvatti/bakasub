import { z } from 'zod'
import type { JobManager } from '../jobs/job-manager'
import type { StartPreviewService } from '../preflight/start-preview'
import { revealOutputs } from '../jobs/reveal-outputs'
import { JobCreateRequestSchema, jobMemoryModeSchema, modelIdSchema } from '../jobs/job-spec'
import { defineOperation, type AnyOperation } from './operation'
import type { ExternalOpener } from './ports'

const byId = z.object({ id: z.string().min(1).max(64) })

const isoDate = z.string().datetime({ offset: true })
const historyInput = z.object({
  limit: z.number().int().min(1).max(200),
  offset: z.number().int().min(0).max(1_000_000),
  status: z
    .enum(['completed', 'completed-with-warnings', 'failed', 'cancelled', 'interrupted'])
    .optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  query: z.string().trim().min(1).max(200).optional()
})
const purgeInput = z.union([
  byId.strict(),
  z.object({ olderThanDays: z.number().int().min(1).max(3650) }).strict()
])

export function jobOperations(deps: {
  jobs: JobManager
  startPreview: StartPreviewService
  opener: Pick<ExternalOpener, 'showItemInFolder'>
}): AnyOperation[] {
  return [
    defineOperation('jobs:create', {
      input: JobCreateRequestSchema,
      handle: (request) => deps.jobs.create(request)
    }),
    defineOperation('jobs:start-preview', {
      input: JobCreateRequestSchema,
      handle: (request) => deps.startPreview.preview(request)
    }),
    defineOperation('jobs:list', { handle: () => deps.jobs.list() }),
    defineOperation('jobs:get', { input: byId, handle: ({ id }) => deps.jobs.get(id) }),
    defineOperation('jobs:cancel', { input: byId, handle: ({ id }) => deps.jobs.cancel(id) }),
    defineOperation('jobs:retry', {
      input: byId.extend({ memory: jobMemoryModeSchema.optional() }),
      handle: ({ id, memory }) => deps.jobs.retry(id, memory)
    }),
    defineOperation('jobs:retry-lines', {
      input: byId.extend({ model: modelIdSchema.optional() }),
      handle: ({ id, model }) => deps.jobs.retryLines(id, model)
    }),
    defineOperation('jobs:retranslate', {
      input: byId,
      handle: ({ id }) => deps.jobs.retranslate(id)
    }),
    defineOperation('jobs:set-memory', {
      input: byId.extend({ memory: jobMemoryModeSchema }),
      handle: ({ id, memory }) => deps.jobs.setMemory(id, memory)
    }),
    defineOperation('jobs:set-model', {
      input: byId.extend({ model: modelIdSchema }),
      handle: ({ id, model }) => deps.jobs.setModel(id, model)
    }),
    defineOperation('jobs:confirm', { input: byId, handle: ({ id }) => deps.jobs.confirm(id) }),
    defineOperation('jobs:dismiss-consistency', {
      input: byId,
      handle: ({ id }) => deps.jobs.dismissConsistency(id)
    }),
    defineOperation('jobs:reveal', {
      input: byId,
      handle: async ({ id }) =>
        revealOutputs((await deps.jobs.get(id)).result?.outputs ?? [], {
          show: (p) => deps.opener.showItemInFolder(p)
        })
    }),
    defineOperation('jobs:preflight', {
      input: byId,
      handle: async ({ id }) => (await deps.jobs.preflight(id)) ?? null
    }),
    defineOperation('jobs:remove', {
      input: byId,
      handle: async ({ id }) => {
        await deps.jobs.remove(id)
        return { removed: true as const }
      }
    }),
    defineOperation('jobs:clear-completed', {
      handle: async () => ({ removed: await deps.jobs.clearFinished() })
    }),
    defineOperation('jobs:history', {
      input: historyInput,
      handle: (request) => deps.jobs.history(request)
    }),
    defineOperation('jobs:purge', {
      input: purgeInput,
      handle: (request) => deps.jobs.purge(request)
    })
  ]
}
