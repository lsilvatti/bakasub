import type { FastifyInstance } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import type { z } from 'zod'

/**
 * Definition of a read-only (`GET`) HTTP route mounted under `/api/v1` (or another versioned
 * prefix). Only `GET` is representable here, so routes registered through `ReadRouteRegistry`
 * cannot mutate state.
 */
export interface ReadRoute<
  Q extends z.ZodTypeAny | undefined = z.ZodTypeAny | undefined,
  R = unknown
> {
  readonly path: `/${string}`
  readonly query?: Q
  readonly handle: (query: Q extends z.ZodTypeAny ? z.infer<Q> : undefined) => Promise<R> | R
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyReadRoute = ReadRoute<any, any>

export function defineReadRoute<Q extends z.ZodTypeAny | undefined = undefined, R = unknown>(
  route: ReadRoute<Q, R>
): ReadRoute<Q, R> {
  assertValidSubpath(route.path)
  return route
}

function assertValidSubpath(path: string): void {
  if (!path.startsWith('/') || path.includes('?') || path.includes('#') || path.includes('..')) {
    throw new Error(`Invalid read-only route path: "${path}"`)
  }
  if (path.includes('//')) {
    throw new Error(`Invalid read-only route path (double slash): "${path}"`)
  }
  if (path.length > 1 && path.endsWith('/')) {
    throw new Error(`Invalid read-only route path (trailing slash): "${path}"`)
  }
}

function normalizePrefix(prefix: string): string {
  const trimmed = prefix.endsWith('/') && prefix.length > 1 ? prefix.slice(0, -1) : prefix
  if (!trimmed.startsWith('/')) throw new Error(`Invalid route prefix: "${prefix}"`)
  return trimmed === '/' ? '' : trimmed
}

/**
 * Internal extension point for read-only dashboard routes. New `GET` endpoints are added here
 * (or via `register(...)`) without modifying the HTTP server bootstrap or authentication wiring.
 */
export class ReadRouteRegistry {
  private readonly byPath = new Map<string, AnyReadRoute>()

  constructor(routes: readonly AnyReadRoute[] = []) {
    for (const route of routes) this.register(route)
  }

  register(route: AnyReadRoute): this {
    assertValidSubpath(route.path)
    if (this.byPath.has(route.path)) {
      throw new Error(`Duplicate read-only route: ${route.path}`)
    }
    this.byPath.set(route.path, route)
    return this
  }

  has(path: string): boolean {
    return this.byPath.has(path)
  }

  list(): AnyReadRoute[] {
    return [...this.byPath.values()]
  }

  mount(app: FastifyInstance, prefix = '/api/v1'): void {
    const base = normalizePrefix(prefix)
    const api = app.withTypeProvider<ZodTypeProvider>()

    for (const route of this.byPath.values()) {
      const fullPath = route.path === '/' ? base || '/' : `${base}${route.path}`
      api.get(
        fullPath,
        {
          config: { auth: 'readonly' },
          ...(route.query ? { schema: { querystring: route.query } } : {})
        },
        async (req) => route.handle(req.query)
      )
    }
  }
}
