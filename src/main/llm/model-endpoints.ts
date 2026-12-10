import { z } from 'zod'
import type { CatalogSnapshot, ModelInfo, ModelRouting } from './model-catalog'

/** Provider prices fluctuate intraday; 1h TTL suffices for preflight estimates and jobs. */
export const ENDPOINTS_TTL_MS = 3_600_000

/** Low-precision quantizations excluded from routing when alternatives exist. */
const LOW_QUANTIZATIONS = new Set(['fp4', 'int4'])

/**
 * Input-to-output token ratio used to pick the cheapest endpoint. Translation requests send
 * System Prompt + `<context>` + targets and receive only targets (~1.2x + JSON): ~3:1.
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
 * Computes price-sorted routing (`provider.sort: 'price'`) and the cheapest reachable floor
 * pricing. Excludes fp4/int4 when alternatives exist; when `structuredOutputs` is enabled,
 * derives the floor from endpoints supporting strict schemas.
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
 * Shared in-flight `GET /endpoints` request. Aborted only when every waiter cancels so a
 * cancelled batch does not abort another file's preflight.
 */
interface Flight {
  readonly promise: Promise<ModelRouting | undefined>
  readonly controller: AbortController
  waiters: number
}

/**
 * In-memory cache for `routingOf` with request coalescing for concurrent callers.
 * Network failures fall back to stale cache or undefined (catalog pricing).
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

  /** Starts a shared request. Never rejects; failures fall back to cached routing or undefined. */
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

  /** Joins an in-flight request; aborting `signal` only cancels this waiter unless it is the last. */
  private join(flight: Flight, signal?: AbortSignal): Promise<ModelRouting | undefined> {
    flight.waiters++
    if (!signal) return flight.promise
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        flight.waiters--
        if (flight.waiters === 0) {
          // Last waiter left: evict and abort so the next caller starts a fresh request.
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

/** Wraps a catalog so `find` enriches matched models with endpoint `routing`. */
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
