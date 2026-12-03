import { z } from 'zod'
import type { VideoToolManager } from '../sidecars/types'
import { defineOperation, type AnyOperation } from './operation'

const installInput = z.object({
  tools: z
    .array(z.string().regex(/^[a-z0-9_-]{1,32}$/))
    .min(1)
    .max(16)
})

export function sidecarOperations(deps: {
  sidecars: Pick<VideoToolManager, 'check' | 'plan' | 'install' | 'cancel'>
}): AnyOperation[] {
  return [
    defineOperation('sidecars:check', { handle: () => deps.sidecars.check() }),
    defineOperation('sidecars:plan', {
      input: installInput,
      handle: ({ tools }) => deps.sidecars.plan(tools)
    }),
    defineOperation('sidecars:install', {
      input: installInput,
      handle: ({ tools }) => deps.sidecars.install(tools)
    }),
    defineOperation('sidecars:cancel', {
      handle: () => ({ cancelled: deps.sidecars.cancel() })
    })
  ]
}
