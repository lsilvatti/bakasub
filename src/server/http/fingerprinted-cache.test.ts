import { describe, expect, it, vi } from 'vitest'
import { FingerprintedCache } from './fingerprinted-cache'

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe('FingerprintedCache', () => {
  it('reuses the snapshot while the fingerprint is unchanged', async () => {
    const compute = vi.fn(async () => ({ n: 1 }))
    const cache = new FingerprintedCache({ fingerprint: async () => 'a', compute })
    const first = await cache.get()
    expect(await cache.get()).toBe(first)
    expect(compute).toHaveBeenCalledTimes(1)
  })

  it('recomputes when the fingerprint changes', async () => {
    let fp = 'a'
    const compute = vi.fn(async () => fp)
    const cache = new FingerprintedCache({ fingerprint: async () => fp, compute })
    expect(await cache.get()).toBe('a')
    fp = 'b'
    expect(await cache.get()).toBe('b')
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('recomputes after invalidate() even with the same fingerprint', async () => {
    const compute = vi.fn(async () => ({}))
    const cache = new FingerprintedCache({ fingerprint: async () => 'a', compute })
    await cache.get()
    cache.invalidate()
    await cache.get()
    expect(compute).toHaveBeenCalledTimes(2)
  })

  it('shares one compute between concurrent readers', async () => {
    const gate = deferred<number>()
    const compute = vi.fn(() => gate.promise)
    const cache = new FingerprintedCache({ fingerprint: async () => 'a', compute })
    const reads = Promise.all([cache.get(), cache.get(), cache.get()])
    await vi.waitFor(() => expect(compute).toHaveBeenCalled())
    gate.resolve(7)
    expect(await reads).toEqual([7, 7, 7])
    expect(compute).toHaveBeenCalledTimes(1)
  })

  it('does not store a snapshot computed across an invalidation', async () => {
    const gate = deferred<string>()
    const compute = vi.fn().mockReturnValueOnce(gate.promise).mockResolvedValue('fresh')
    const cache = new FingerprintedCache({ fingerprint: async () => 'a', compute })
    const stale = cache.get()
    await vi.waitFor(() => expect(compute).toHaveBeenCalledTimes(1))
    cache.invalidate()
    gate.resolve('stale')
    expect(await stale).toBe('stale')
    expect(await cache.get()).toBe('fresh')
  })

  it('does not cache a failed compute', async () => {
    const compute = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue('ok')
    const cache = new FingerprintedCache({ fingerprint: async () => 'a', compute })
    await expect(cache.get()).rejects.toThrow('boom')
    expect(await cache.get()).toBe('ok')
  })
})
