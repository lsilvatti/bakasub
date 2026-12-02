import { describe, expect, it, vi, type Mock } from 'vitest'
import { z } from 'zod'
import { AppError } from '../errors'
import { defineOperation, type AnyOperation } from './operation'
import type { FilePicker } from './ports'
import { runOperation } from './run-operation'

const ctx = { files: {} as FilePicker }
type Fn = (...args: unknown[]) => void
const log = (): { warn: Mock<Fn>; error: Mock<Fn> } => ({ warn: vi.fn<Fn>(), error: vi.fn<Fn>() })

const get = (handle: (p: { id: string }) => unknown): AnyOperation =>
  defineOperation('jobs:get', {
    input: z.object({ id: z.string().min(1) }),
    handle: handle as never
  })

describe('runOperation', () => {
  it('passes the parsed payload and wraps the result', async () => {
    const handle = vi.fn(async ({ id }: { id: string }) => ({ id }))
    await expect(runOperation(get(handle), { id: 'j1', extra: 1 }, ctx, log())).resolves.toEqual({
      ok: true,
      data: { id: 'j1' }
    })
    // Zod strips unknown keys before the handler sees them.
    expect(handle).toHaveBeenCalledWith({ id: 'j1' }, ctx)
  })

  it('rejects an invalid payload without calling the handler', async () => {
    const handle = vi.fn()
    const res = await runOperation(get(handle), { id: '' }, ctx, log())
    expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })
    expect(handle).not.toHaveBeenCalled()
  })

  it('keeps the code of a domain error', async () => {
    const l = log()
    const res = await runOperation(
      get(() => {
        throw new AppError('JOB_NOT_FOUND', 'no job j1')
      }),
      { id: 'j1' },
      ctx,
      l
    )
    expect(res).toEqual({ ok: false, error: { code: 'JOB_NOT_FOUND', message: 'no job j1' } })
    expect(l.warn).toHaveBeenCalledWith('jobs:get -> JOB_NOT_FOUND: no job j1')
  })

  it('maps any other failure to INTERNAL and logs it', async () => {
    const l = log()
    const boom = new Error('boom')
    const res = await runOperation(
      get(async () => Promise.reject(boom)),
      { id: 'j1' },
      ctx,
      l
    )
    expect(res).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'boom' } })
    expect(l.error).toHaveBeenCalledWith('handler failed: jobs:get', boom)
  })

  it('passes the raw payload when the operation takes none', async () => {
    const op = defineOperation('jobs:list', { handle: () => [] })
    await expect(runOperation(op, undefined, ctx, log())).resolves.toEqual({ ok: true, data: [] })
  })
})
