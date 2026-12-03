import { z } from 'zod'
import type { CatalogSnapshot, ModelInfo, ModelRouting } from './model-catalog'

/** Preços por provedor mudam ao longo do dia (promoções); 1 h basta para a estimativa e o job. */
export const ENDPOINTS_TTL_MS = 3_600_000

/** Quantizações que pioram a tradução: fora do roteamento quando o modelo tem alternativa. */
const LOW_QUANTIZATIONS = new Set(['fp4', 'int4'])

const price = z.union([z.string(), z.number()]).transform(Number)
const RawEndpoint = z.looseObject({
  quantization: z.string().nullish(),
  pricing: z.looseObject({ prompt: price, completion: price }),
  supported_parameters: z.array(z.string()).optional()
})

interface Endpoint {
  quantization: string
  prompt: number
  completion: number
  structuredOutputs: boolean
}

function parseEndpoint(raw: unknown): Endpoint | null {
  const r = RawEndpoint.safeParse(raw)
  if (!r.success) return null
  const { prompt, completion } = r.data.pricing
  if (!(prompt >= 0 && completion >= 0)) return null
  return {
    quantization: r.data.quantization || 'unknown',
    prompt,
    completion,
    structuredOutputs: r.data.supported_parameters?.includes('structured_outputs') ?? false
  }
}

/**
 * Como os pedidos do modelo são roteados (`provider.sort: 'price'`) e o preço do provedor mais
 * barato que eles podem alcançar. Sem fp4/int4 quando há outro endpoint; com `structuredOutputs`,
 * o piso vem dos endpoints que suportam o esquema estrito (o 1º modo de saída).
 */
export function routingOf(
  raw: readonly unknown[],
  model: Pick<ModelInfo, 'structuredOutputs'>
): ModelRouting {
  const all = raw.map(parseEndpoint).filter((e): e is Endpoint => e !== null)
  const good = all.filter((e) => !LOW_QUANTIZATIONS.has(e.quantization))
  const quantizations =
    good.length && good.length < all.length
      ? [...new Set(good.map((e) => e.quantization))]
      : undefined
  const reachable = good.length ? good : all
  const strict = model.structuredOutputs ? reachable.filter((e) => e.structuredOutputs) : []
  const pool = strict.length ? strict : reachable
  // "Mais barato" como o pedido de tradução gasta: entrada e saída somadas.
  const floor = pool.reduce<Endpoint | null>(
    (best, e) => (!best || e.prompt + e.completion < best.prompt + best.completion ? e : best),
    null
  )
  return {
    ...(floor ? { floorPricing: { prompt: floor.prompt, completion: floor.completion } } : {}),
    ...(quantizations ? { quantizations } : {})
  }
}

export interface EndpointSource {
  listEndpoints(modelId: string, signal?: AbortSignal): Promise<unknown[]>
}

/** `routingOf` com cache em memória. Falha de rede: sem roteamento (preço de vitrine, como antes). */
export class ModelEndpoints {
  private readonly cache = new Map<string, { at: number; routing: ModelRouting }>()
  private readonly now: () => number

  constructor(
    private readonly source: EndpointSource,
    private readonly options: {
      now?: () => number
      onError?: (id: string, err: unknown) => void
    } = {}
  ) {
    this.now = options.now ?? Date.now
  }

  async routing(model: ModelInfo, signal?: AbortSignal): Promise<ModelRouting | undefined> {
    const key = `${model.id}|${model.structuredOutputs}`
    const hit = this.cache.get(key)
    if (hit && this.now() - hit.at < ENDPOINTS_TTL_MS) return hit.routing
    try {
      const routing = routingOf(await this.source.listEndpoints(model.id, signal), model)
      this.cache.set(key, { at: this.now(), routing })
      return routing
    } catch (err) {
      if (signal?.aborted) throw err
      this.options.onError?.(model.id, err)
      return hit?.routing
    }
  }
}

interface ModelLookup {
  find(id: string, signal?: AbortSignal): Promise<ModelInfo | null>
  get(options?: { signal?: AbortSignal }): Promise<CatalogSnapshot>
}

/** O catálogo, com `routing` em cada modelo achado por `find` (estimativa e tradução). */
export function withRouting(catalog: ModelLookup, endpoints: ModelEndpoints): ModelLookup {
  return {
    get: (options) => catalog.get(options),
    find: async (id, signal) => {
      const model = await catalog.find(id, signal)
      if (!model) return null
      const routing = await endpoints.routing(model, signal)
      return routing ? { ...model, routing } : model
    }
  }
}
