import { describe, expect, it, vi } from 'vitest'
import { SharedFlight } from './shared-flight'

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('SharedFlight', () => {
  it('concurrent callers of one key share one task; another key runs its own', async () => {
    const flights = new SharedFlight<number, string>()
    const gate = deferred<string>()
    const task = vi.fn(() => gate.promise)
    const a = flights.run(1, task)
    const b = flights.run(1, task)
    const other = flights.run(2, async () => 'two')
    gate.resolve('one')
    expect(await Promise.all([a, b, other])).toEqual(['one', 'one', 'two'])
    expect(task).toHaveBeenCalledTimes(1)
    expect(flights.has(1)).toBe(false)
  })

  it('aborting one caller rejects only its wait; the task keeps running for the others', async () => {
    const flights = new SharedFlight<number, string>()
    const gate = deferred<string>()
    let taskSignal!: AbortSignal
    const first = new AbortController()
    const a = flights.run(
      1,
      (s) => {
        taskSignal = s
        return gate.promise
      },
      first.signal
    )
    const b = flights.run(1, () => Promise.resolve('unused'), new AbortController().signal)
    await vi.waitFor(() => expect(taskSignal).toBeDefined())
    first.abort()
    await expect(a).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(taskSignal.aborted).toBe(false)
    gate.resolve('done')
    expect(await b).toBe('done')
  })

  it('the task is aborted only when every caller gave up; the next caller starts afresh', async () => {
    const flights = new SharedFlight<number, string>()
    let taskSignal!: AbortSignal
    const one = new AbortController()
    const two = new AbortController()
    const task = vi.fn(
      (s: AbortSignal) =>
        new Promise<string>((_, reject) => {
          taskSignal = s
          s.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )
    const a = flights.run(1, task, one.signal)
    const b = flights.run(1, task, two.signal)
    await vi.waitFor(() => expect(taskSignal).toBeDefined())
    one.abort()
    expect(taskSignal.aborted).toBe(false)
    two.abort()
    expect(taskSignal.aborted).toBe(true)
    await expect(a).rejects.toMatchObject({ code: 'CANCELLED' })
    await expect(b).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(flights.has(1)).toBe(false)
    expect(await flights.run(1, async () => 'fresh')).toBe('fresh')
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('a caller without a signal keeps the task alive; an already aborted signal never starts it', async () => {
    const flights = new SharedFlight<number, string>()
    const gate = deferred<string>()
    let taskSignal!: AbortSignal
    const ctl = new AbortController()
    const pinned = flights.run(1, (s) => {
      taskSignal = s
      return gate.promise
    })
    const leaving = flights.run(1, () => gate.promise, ctl.signal)
    ctl.abort()
    await expect(leaving).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(taskSignal.aborted).toBe(false)
    gate.resolve('kept')
    expect(await pinned).toBe('kept')

    const task = vi.fn(async () => 'never')
    await expect(flights.run(3, task, AbortSignal.abort())).rejects.toMatchObject({
      code: 'CANCELLED'
    })
    expect(task).not.toHaveBeenCalled()
  })

  it('a failure reaches every caller and frees the key', async () => {
    const flights = new SharedFlight<number, string>()
    const task = vi.fn(async () => Promise.reject(new Error('boom')))
    const a = flights.run(1, task)
    const b = flights.run(1, task, new AbortController().signal)
    await expect(a).rejects.toThrow('boom')
    await expect(b).rejects.toThrow('boom')
    expect(flights.has(1)).toBe(false)
  })
})
