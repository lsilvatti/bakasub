import { z } from 'zod'
import type { CatalogSnapshot, ModelInfo, ModelRouting } from './model-catalog'

/** Preços por provedor mudam ao longo do dia (promoções); 1 h basta para a estimativa e o job. */
export const ENDPOINTS_TTL_MS = 3_600_000

/** Quantizações que pioram a tradução: fora do roteamento quando o modelo tem alternativa. */
const LOW_QUANTIZATIONS = new Set(['fp4', 'int4'])

/**
 * Peso da entrada contra a saída ao escolher o endpoint mais barato. Um pedido de tradução manda
 * System Prompt + `<context>` + alvos e recebe só os alvos (~1,2× + JSON): ~3 tokens de entrada
 * por token de saída.
 */
export const PROMPT_TO_COMPLETION_RATIO = 3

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
  // "Mais barato" como o pedido de tradução gasta: entrada e saída na proporção da tradução.
  const cost = (e: Endpoint): number => e.prompt * PROMPT_TO_COMPLETION_RATIO + e.completion
  const floor = pool.reduce<Endpoint | null>(
    (best, e) => (!best || cost(e) < cost(best) ? e : best),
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

/**
 * Um `GET /endpoints` em voo, dividido por todos que pediram o mesmo modelo. Só é abortado quando
 * todos os que esperam desistem (um lote cancelado não derruba o preflight de outro arquivo).
 */
interface Flight {
  readonly promise: Promise<ModelRouting | undefined>
  readonly controller: AbortController
  waiters: number
}

/**
 * `routingOf` com cache em memória. Pedidos simultâneos do mesmo modelo (um lote estimando N
 * arquivos) dividem uma única requisição. Falha de rede: sem roteamento (preço de vitrine, como
 * antes).
 */
export class ModelEndpoints {
  private readonly cache = new Map<string, { at: number; routing: ModelRouting }>()
  private readonly inFlight = new Map<string, Flight>()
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
    signal?.throwIfAborted()
    return this.join(this.inFlight.get(key) ?? this.start(key, model), signal)
  }

  /** A requisição compartilhada. Nunca rejeita: falha = último valor do cache (ou nada). */
  private start(key: string, model: ModelInfo): Flight {
    const controller = new AbortController()
    const run = async (): Promise<ModelRouting | undefined> => {
      try {
        const routing = routingOf(
          await this.source.listEndpoints(model.id, controller.signal),
          model
        )
        this.cache.set(key, { at: this.now(), routing })
        return routing
      } catch (err) {
        if (!controller.signal.aborted) this.options.onError?.(model.id, err)
        return this.cache.get(key)?.routing
      } finally {
        if (this.inFlight.get(key) === flight) this.inFlight.delete(key)
      }
    }
    const flight: Flight = { promise: Promise.resolve().then(run), controller, waiters: 0 }
    this.inFlight.set(key, flight)
    return flight
  }

  /** Espera a requisição compartilhada; o `signal` de quem chama só desiste da espera dele. */
  private join(flight: Flight, signal?: AbortSignal): Promise<ModelRouting | undefined> {
    flight.waiters++
    if (!signal) return flight.promise
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        flight.waiters--
        if (flight.waiters === 0) {
          // Ninguém mais espera: solta a requisição e deixa o próximo pedido começar outra.
          for (const [k, f] of this.inFlight) if (f === flight) this.inFlight.delete(k)
          flight.controller.abort(signal.reason)
        }
        reject(signal.reason)
      }
      signal.addEventListener('abort', onAbort, { once: true })
      void flight.promise.then((routing) => {
        signal.removeEventListener('abort', onAbort)
        resolve(routing)
      })
    })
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
