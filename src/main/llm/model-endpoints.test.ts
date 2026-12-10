import { describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from './model-catalog'
import {
  ENDPOINTS_TTL_MS,
  ModelEndpoints,
  PROMPT_TO_COMPLETION_RATIO,
  routingOf,
  withRouting
} from './model-endpoints'

const ep = (
  quantization: string | null,
  prompt: string,
  completion: string,
  params: string[] = ['structured_outputs']
): unknown => ({ quantization, pricing: { prompt, completion }, supported_parameters: params })

const model = (over: Partial<ModelInfo> = {}): ModelInfo => ({
  id: 'deepseek/v4',
  name: 'V4',
  contextLength: null,
  maxCompletionTokens: null,
  isModerated: false,
  pricing: { prompt: 0.09e-6, completion: 0.18e-6 },
  structuredOutputs: true,
  responseFormat: true,
  ...over
})

describe('routingOf', () => {
  it('floor is the cheapest endpoint that is not fp4/int4, which leave the routing', () => {
    const r = routingOf(
      [
        ep('fp4', '0.00000003', '0.00000005'),
        ep('fp8', '0.00000007', '0.00000014'),
        ep(null, '0.00000021', '0.00000056')
      ],
      model()
    )
    expect(r.floorPricing).toEqual({ prompt: 0.07e-6, completion: 0.14e-6 })
    expect(r.quantizations).toEqual(['fp8', 'unknown'])
  })

  it('with structured outputs, the floor comes from endpoints that support them', () => {
    const r = routingOf(
      [ep('fp8', '0.00000005', '0.0000001', []), ep('fp8', '0.00000009', '0.00000018')],
      model()
    )
    expect(r.floorPricing).toEqual({ prompt: 0.09e-6, completion: 0.18e-6 })
    expect(routingOf([ep('fp8', '0.00000005', '0.0000001', [])], model()).floorPricing).toEqual({
      prompt: 0.05e-6,
      completion: 0.1e-6
    })
  })

  it('only low quantizations: no filter (it would leave no endpoint)', () => {
    const r = routingOf([ep('fp4', '0.00000003', '0.00000005')], model())
    expect(r.quantizations).toBeUndefined()
    expect(r.floorPricing).toEqual({ prompt: 0.03e-6, completion: 0.05e-6 })
  })

  it('floor weighs input against output as a translation spends them (~3:1), not 1:1', () => {
    expect(PROMPT_TO_COMPLETION_RATIO).toBe(3)
    // A: 0.1 + 1.0 = 1.1 (1:1, pricier) but 0.3 + 1.0 = 1.3 weighted; B: 0.8 (1:1) but 1.4 weighted.
    const r = routingOf(
      [ep('fp8', '0.0000003', '0.0000005'), ep('fp8', '0.0000001', '0.000001')],
      model()
    )
    expect(r.floorPricing).toEqual({ prompt: 0.1e-6, completion: 1e-6 })
  })

  it('nothing parseable: no routing data', () => {
    expect(routingOf([{ pricing: { prompt: '-1', completion: '-1' } }, 'x'], model())).toEqual({})
  })
})

describe('ModelEndpoints', () => {
  it('caches for an hour; a failure falls back to the last value, then to nothing', async () => {
    let now = 0
    const listEndpoints = vi.fn(async () => [ep('fp8', '0.00000007', '0.00000014')])
    const onError = vi.fn()
    const e = new ModelEndpoints({ listEndpoints }, { now: () => now, onError })
    const first = await e.routing(model())
    await e.routing(model())
    expect(listEndpoints).toHaveBeenCalledTimes(1)
    now = ENDPOINTS_TTL_MS
    listEndpoints.mockRejectedValueOnce(new Error('offline'))
    expect(await e.routing(model())).toEqual(first)
    expect(onError).toHaveBeenCalledOnce()
    listEndpoints.mockRejectedValueOnce(new Error('offline'))
    expect(await e.routing(model({ id: 'other/m' }))).toBeUndefined()
  })

  it('withRouting adds the routing to the model found', async () => {
    const m = model()
    const catalog = { find: vi.fn(async () => m), get: vi.fn() }
    const e = new ModelEndpoints({
      listEndpoints: async () => [ep('fp8', '0.00000007', '0.00000014')]
    })
    const found = await withRouting(catalog, e).find('deepseek/v4')
    expect(found?.routing?.floorPricing).toEqual({ prompt: 0.07e-6, completion: 0.14e-6 })
    catalog.find.mockResolvedValueOnce(null as never)
    expect(await withRouting(catalog, e).find('x')).toBeNull()
  })

  it('simultaneous calls for the same model share one request', async () => {
    const release: Array<(v: unknown[]) => void> = []
    const listEndpoints = vi.fn(() => new Promise<unknown[]>((r) => release.push(r)))
    const e = new ModelEndpoints({ listEndpoints })
    const calls = [e.routing(model()), e.routing(model()), e.routing(model())]
    // `structuredOutputs` changes the floor price, so it uses a distinct cache key and request.
    const other = e.routing(model({ structuredOutputs: false }))
    await vi.waitFor(() => expect(release).toHaveLength(2))
    release[0]([ep('fp8', '0.00000007', '0.00000014')])
    release[1]([])
    const results = await Promise.all(calls)
    expect(results.every((r) => r === results[0])).toBe(true)
    expect(results[0]?.floorPricing).toEqual({ prompt: 0.07e-6, completion: 0.14e-6 })
    expect(await other).toEqual({})
    await e.routing(model())
    expect(listEndpoints).toHaveBeenCalledTimes(2)
  })

  it('a shared failure is reported once and every waiter gets the fallback', async () => {
    const onError = vi.fn()
    const listEndpoints = vi.fn(async () => {
      throw new Error('offline')
    })
    const e = new ModelEndpoints({ listEndpoints }, { onError })
    expect(await Promise.all([e.routing(model()), e.routing(model())])).toEqual([
      undefined,
      undefined
    ])
    expect(listEndpoints).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledOnce()
    // Once the failed flight settles, the next call retries.
    await e.routing(model())
    expect(listEndpoints).toHaveBeenCalledTimes(2)
  })

  it('one waiter giving up keeps the request alive for the others', async () => {
    let release!: (v: unknown[]) => void
    let sourceSignal: AbortSignal | undefined
    const listEndpoints = vi.fn((_id: string, signal?: AbortSignal) => {
      sourceSignal = signal
      return new Promise<unknown[]>((r) => (release = r))
    })
    const e = new ModelEndpoints({ listEndpoints })
    const ctrl = new AbortController()
    const leaving = e.routing(model(), ctrl.signal)
    const staying = e.routing(model(), new AbortController().signal)
    await Promise.resolve()
    ctrl.abort()
    await expect(leaving).rejects.toThrow()
    expect(sourceSignal?.aborted).toBe(false)
    release([ep('fp8', '0.00000007', '0.00000014')])
    expect((await staying)?.floorPricing).toEqual({ prompt: 0.07e-6, completion: 0.14e-6 })
  })

  it('every waiter giving up aborts the request; the next call starts a new one', async () => {
    const signals: AbortSignal[] = []
    const onError = vi.fn()
    const listEndpoints = vi.fn(
      (_id: string, signal?: AbortSignal) =>
        new Promise<unknown[]>((resolve, reject) => {
          signals.push(signal!)
          signal!.addEventListener('abort', () => reject(signal!.reason))
          if (signals.length > 1) resolve([ep('fp8', '0.00000007', '0.00000014')])
        })
    )
    const e = new ModelEndpoints({ listEndpoints }, { onError })
    const a = new AbortController()
    const b = new AbortController()
    const calls = [e.routing(model(), a.signal), e.routing(model(), b.signal)]
    await Promise.resolve()
    a.abort()
    expect(signals[0].aborted).toBe(false)
    b.abort()
    expect(signals[0].aborted).toBe(true)
    for (const c of calls) await expect(c).rejects.toThrow()
    const routing = await e.routing(model())
    expect(listEndpoints).toHaveBeenCalledTimes(2)
    expect(routing?.floorPricing).toEqual({ prompt: 0.07e-6, completion: 0.14e-6 })
    expect(onError).not.toHaveBeenCalled()
  })

  it('an already aborted signal throws without a request', async () => {
    const listEndpoints = vi.fn(async () => [])
    const e = new ModelEndpoints({ listEndpoints })
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(e.routing(model(), ctrl.signal)).rejects.toThrow()
    expect(listEndpoints).not.toHaveBeenCalled()
  })
})
