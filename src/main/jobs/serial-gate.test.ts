import { describe, expect, it } from 'vitest'
import { AppError } from '../errors'
import { createSerialGate } from './serial-gate'

const deferred = (): { promise: Promise<void>; resolve: () => void } => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}
const tick = (): Promise<void> => new Promise((r) => setImmediate(r))

describe('createSerialGate', () => {
  it('runs one task at a time, in arrival order', async () => {
    const gate = createSerialGate()
    const signal = new AbortController().signal
    const log: string[] = []
    const first = deferred()
    const a = gate.run(signal, async () => {
      log.push('a:start')
      await first.promise
      log.push('a:end')
    })
    const b = gate.run(signal, async () => {
      log.push('b')
    })
    await tick()
    expect(log).toEqual(['a:start'])
    first.resolve()
    await Promise.all([a, b])
    expect(log).toEqual(['a:start', 'a:end', 'b'])
  })

  it('releases the turn when a task fails', async () => {
    const gate = createSerialGate()
    const signal = new AbortController().signal
    await expect(gate.run(signal, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    await expect(gate.run(signal, async () => 'ok')).resolves.toBe('ok')
  })

  it('a task cancelled while waiting never runs and does not hold the queue', async () => {
    const gate = createSerialGate()
    const free = new AbortController().signal
    const first = deferred()
    const a = gate.run(free, () => first.promise)
    const ctrl = new AbortController()
    let ran = false
    const b = gate.run(ctrl.signal, async () => {
      ran = true
    })
    const log: string[] = []
    const c = gate.run(free, async () => {
      log.push('c')
    })
    ctrl.abort()
    const err = await b.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AppError)
    expect((err as AppError).code).toBe('CANCELLED')
    await tick()
    expect(log).toEqual([])
    first.resolve()
    await Promise.all([a, c])
    expect(ran).toBe(false)
    expect(log).toEqual(['c'])
  })

  it('calls onWait only when another task is ahead', async () => {
    const gate = createSerialGate()
    const signal = new AbortController().signal
    const waited: string[] = []
    const first = deferred()
    const a = gate.run(
      signal,
      () => first.promise,
      () => waited.push('a')
    )
    const b = gate.run(
      signal,
      async () => undefined,
      () => waited.push('b')
    )
    expect(waited).toEqual(['b'])
    first.resolve()
    await Promise.all([a, b])
    await gate.run(
      signal,
      async () => undefined,
      () => waited.push('c')
    )
    expect(waited).toEqual(['b'])
  })

  it('rejects at once when already cancelled', async () => {
    const gate = createSerialGate()
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(gate.run(ctrl.signal, async () => 1)).rejects.toMatchObject({ code: 'CANCELLED' })
    await expect(gate.run(new AbortController().signal, async () => 2)).resolves.toBe(2)
  })
})
