import { realpath, stat } from 'node:fs/promises'
import { z } from 'zod'
import {
  BatchCreateRequestSchema,
  BatchPlanRequestSchema,
  type BatchService
} from '../batch/batch-service'
import { defineOperation, type AnyOperation } from './operation'

const byId = z.object({ id: z.string().min(1).max(64) })

export function batchOperations(deps: { batches: BatchService }): AnyOperation[] {
  return [
    defineOperation('batches:plan', {
      input: BatchPlanRequestSchema,
      handle: (req, ctx) => deps.batches.plan(req, { confine: ctx.confinePath })
    }),
    defineOperation('batches:create', {
      input: BatchCreateRequestSchema,
      handle: (req) => deps.batches.create(req)
    }),
    defineOperation('batches:list', { handle: () => deps.batches.list() }),
    defineOperation('batches:get', { input: byId, handle: ({ id }) => deps.batches.get(id) }),
    defineOperation('batches:jobs', { input: byId, handle: ({ id }) => deps.batches.jobs(id) }),
    defineOperation('batches:cancel', {
      input: byId,
      handle: ({ id }) => deps.batches.cancel(id)
    }),
    defineOperation('batches:confirm', {
      input: byId,
      handle: ({ id }) => deps.batches.confirm(id)
    }),
    defineOperation('batches:retry-failed', {
      input: byId,
      handle: ({ id }) => deps.batches.retryFailed(id)
    }),
    defineOperation('batches:remove', {
      input: byId,
      handle: async ({ id }) => {
        await deps.batches.remove(id)
        return { removed: true as const }
      }
    }),
    defineOperation('dialog:open-folder', {
      handle: async (_req, ctx) => {
        const picked = await ctx.files.openDirectory()
        if (!picked) return { path: null }
        const real = await realpath(picked)
        return { path: (await stat(real)).isDirectory() ? real : null }
      }
    })
  ]
}
