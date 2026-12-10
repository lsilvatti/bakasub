import { describe, expect, it } from 'vitest'
import { withPathLock } from './path-lock'

const tick = (): Promise<void> => new Promise<void>((r) => setTimeout(r, 5))

describe('withPathLock', () => {
  it('serializes operations on the same path', async () => {
    const order: string[] = []
    let release!: () => void
    const hold = new Promise<void>((r) => (release = r))
    const a = withPathLock('/x/a.mkv', async () => {
      order.push('a:start')
      await hold
      order.push('a:end')
    })
    const b = withPathLock('/x/a.mkv', async () => void order.push('b'))
    await tick()
    expect(order).toEqual(['a:start'])
    release()
    await Promise.all([a, b])
    expect(order).toEqual(['a:start', 'a:end', 'b'])
  })

  it('shares the lock key for equivalent normalized paths', async () => {
    const order: string[] = []
    let release!: () => void
    const hold = new Promise<void>((r) => (release = r))
    const a = withPathLock('/x/y/../a.mkv', async () => {
      await hold
      order.push('a')
    })
    const b = withPathLock('/x/./a.mkv', async () => void order.push('b'))
    await tick()
    expect(order).toEqual([])
    release()
    await Promise.all([a, b])
    expect(order).toEqual(['a', 'b'])
  })

  it('aborts while waiting without waiting for the holder, running fn, or breaking the queue', async () => {
    const order: string[] = []
    let release!: () => void
    const hold = new Promise<void>((r) => (release = r))
    const a = withPathLock('/x/a.mkv', async () => {
      await hold
      order.push('a')
    })
    const ac = new AbortController()
    const waiter = withPathLock('/x/a.mkv', async () => void order.push('waiter'), ac.signal)
    const c = withPathLock('/x/a.mkv', async () => void order.push('c'))
    await tick()
    ac.abort(new Error('cancelled'))
    await expect(waiter).rejects.toThrow('cancelled')
    expect(order).toEqual([])
    release()
    await Promise.all([a, c])
    expect(order).toEqual(['a', 'c'])
  })

  it('rejects immediately without running fn when signal is already aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    let ran = false
    await expect(
      withPathLock('/x/b.mkv', async () => void (ran = true), ac.signal)
    ).rejects.toBeDefined()
    expect(ran).toBe(false)
  })

  it('releases the lock when fn throws', async () => {
    await expect(
      withPathLock('/x/c.mkv', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
    await expect(withPathLock('/x/c.mkv', async () => 1)).resolves.toBe(1)
  })
})
