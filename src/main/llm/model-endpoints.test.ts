import { describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from './model-catalog'
import { ENDPOINTS_TTL_MS, ModelEndpoints, routingOf, withRouting } from './model-endpoints'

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
})
