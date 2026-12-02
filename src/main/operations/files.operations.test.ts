import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubtitleInspection } from '../../shared/ipc-contract'
import { fileOperations } from './files.operations'
import { invoker } from './test-utils'

describe('files:inspect operation', () => {
  const inspect = vi.fn()
  let ops: ReturnType<typeof invoker>
  beforeEach(() => {
    inspect.mockReset()
    ops = invoker(fileOperations({ inspect }))
  })

  it('validates the payload at the boundary', () => {
    const input = ops.input('files:inspect')
    expect(input.safeParse({ path: '/a/b.srt' }).success).toBe(true)
    expect(input.safeParse({}).success).toBe(false)
    expect(input.safeParse({ path: '' }).success).toBe(false)
    expect(input.safeParse({ path: 'x'.repeat(4097) }).success).toBe(false)
    expect(input.safeParse({ path: 42 }).success).toBe(false)
  })

  it('delegates to the inspector with the path', async () => {
    const res = { file: { name: 'b.srt' } } as SubtitleInspection
    inspect.mockResolvedValue(res)
    await expect(ops.invoke('files:inspect', { path: '/a/b.srt' })).resolves.toBe(res)
    expect(inspect).toHaveBeenCalledWith('/a/b.srt')
  })

  it('propagates inspector errors to the envelope', async () => {
    inspect.mockRejectedValue(new Error('boom'))
    await expect(ops.invoke('files:inspect', { path: '/a.srt' })).rejects.toThrow('boom')
  })
})
