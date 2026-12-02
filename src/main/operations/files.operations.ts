import { z } from 'zod'
import { inspectSubtitle } from '../files/subtitle-inspector'
import { defineOperation, type AnyOperation } from './operation'

export function fileOperations(deps: { inspect?: typeof inspectSubtitle } = {}): AnyOperation[] {
  const inspect = deps.inspect ?? inspectSubtitle
  return [
    defineOperation('files:inspect', {
      input: z.object({ path: z.string().min(1).max(4096) }),
      handle: ({ path }) => inspect(path)
    })
  ]
}
