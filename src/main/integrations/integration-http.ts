import type { IntegrationConfig } from '../../shared/ipc-contract'
import { redactor, type ScopedLogger } from '../logging/logger'

export const DEFAULT_INTEGRATION_TIMEOUT_MS = 10_000

export type IntegrationHttpErrorCode =
  'UNREACHABLE' | 'UNAUTHORIZED' | 'TIMEOUT' | 'DISABLED' | 'UNCONFIGURED' | `HTTP_${number}`

export interface IntegrationRequestContext<TError extends Error> {
  serviceName: string
  config: IntegrationConfig
  getApiKey: () => Promise<string | null>
  urlOverride?: string
  apiKeyOverride?: string
  authHeaders: (apiKey: string) => Record<string, string>
  isValidApiKey?: (apiKey: string) => boolean
  fetch: typeof fetch
  log: Pick<ScopedLogger, 'error'>
  timeoutMs: number
  createError: (
    code: IntegrationHttpErrorCode,
    message: string,
    options?: { status?: number }
  ) => TError
}

export interface IntegrationRequestOptions {
  method: 'GET' | 'POST' | 'PATCH'
  path: string
  body?: unknown
  form?: URLSearchParams
  expectJson: boolean
  signal?: AbortSignal
}

export function sanitizeIntegrationMessage(text: string, apiKey?: string | null): string {
  const redacted = redactor.text(text)
  if (!apiKey) return redacted
  return redacted.split(apiKey).join('***')
}

export function buildIntegrationEndpointUrl<TError extends Error>(
  baseUrl: string,
  path: string,
  serviceName: string,
  createError: IntegrationRequestContext<TError>['createError']
): URL {
  const normalized = baseUrl.trim().replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(`${normalized}${path}`)
  } catch {
    throw createError('UNCONFIGURED', `${serviceName} URL is invalid`)
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw createError('UNCONFIGURED', `${serviceName} URL is not allowed`)
  }
  return parsed
}

export interface IntegrationBinaryResponse {
  body: Uint8Array
  contentType: string
}

async function sendIntegrationRequest<TError extends Error>(
  ctx: IntegrationRequestContext<TError>,
  opts: IntegrationRequestOptions & { accept: string; quietStatuses?: readonly number[] }
): Promise<Response> {
  const rawUrl = (ctx.urlOverride ?? ctx.config.url).trim()
  const apiKey = ctx.apiKeyOverride !== undefined ? ctx.apiKeyOverride : await ctx.getApiKey()
  if (!rawUrl || !apiKey) {
    throw ctx.createError('UNCONFIGURED', `${ctx.serviceName} URL or API key is not configured`)
  }
  const keyValid = ctx.isValidApiKey ? ctx.isValidApiKey(apiKey) : !/[\r\n]/.test(apiKey)
  if (!keyValid) {
    throw ctx.createError('UNAUTHORIZED', `${ctx.serviceName} API key contains invalid characters`)
  }

  const endpointUrl = buildIntegrationEndpointUrl(
    rawUrl,
    opts.path,
    ctx.serviceName,
    ctx.createError
  )
  const headers: Record<string, string> = {
    Accept: opts.accept,
    ...ctx.authHeaders(apiKey)
  }

  let requestBody: string | undefined
  if (opts.form !== undefined) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8'
    requestBody = opts.form.toString()
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    requestBody = JSON.stringify(opts.body)
  }

  const timeout = AbortSignal.timeout(ctx.timeoutMs)
  const combinedSignal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout

  let res: Response
  try {
    res = await ctx.fetch(endpointUrl, {
      method: opts.method,
      headers,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      signal: combinedSignal
    })
  } catch (err) {
    if (timeout.aborted || (err instanceof Error && err.name === 'TimeoutError')) {
      const msg = `${ctx.serviceName} request timed out (${ctx.timeoutMs} ms): ${opts.method} ${opts.path}`
      ctx.log.error(msg)
      throw ctx.createError('TIMEOUT', msg)
    }
    const rawReason = err instanceof Error ? err.message : 'network error'
    const safeReason = sanitizeIntegrationMessage(rawReason, apiKey)
    const msg = opts.signal?.aborted
      ? `${ctx.serviceName} request cancelled: ${opts.method} ${opts.path}`
      : `${ctx.serviceName} unreachable on ${opts.method} ${opts.path}`
    ctx.log.error(`${msg}: ${safeReason}`)
    throw ctx.createError('UNREACHABLE', msg)
  }

  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel().catch(() => undefined)
    const msg = `${ctx.serviceName} rejected API key (${res.status}) on ${opts.method} ${opts.path}`
    ctx.log.error(msg)
    throw ctx.createError('UNAUTHORIZED', msg, { status: res.status })
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined)
    const code = `HTTP_${res.status}` as const
    const msg = `${ctx.serviceName} ${code} on ${opts.method} ${opts.path}`
    if (!opts.quietStatuses?.includes(res.status)) ctx.log.error(msg)
    throw ctx.createError(code, msg, { status: res.status })
  }

  return res
}

/**
 * Shared HTTP executor for external media-server integrations (Jellyfin, Bazarr, etc.):
 * handles URL validation, API-key redaction, 10 s abort timeout, and typed error mapping.
 */
export async function executeIntegrationRequest<TError extends Error>(
  ctx: IntegrationRequestContext<TError>,
  opts: IntegrationRequestOptions
): Promise<unknown> {
  const res = await sendIntegrationRequest(ctx, { ...opts, accept: 'application/json' })

  if (!opts.expectJson) {
    await res.body?.cancel().catch(() => undefined)
    return undefined
  }

  try {
    return (await res.json()) as unknown
  } catch {
    const msg = `${ctx.serviceName} returned invalid JSON on ${opts.method} ${opts.path}`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }
}

/**
 * Binary image variant of `executeIntegrationRequest`: enforces `image/*` content-type and
 * `maxBytes` cap while preserving API-key auth, redaction, timeout, and error mapping.
 */
export async function executeIntegrationBinaryRequest<TError extends Error>(
  ctx: IntegrationRequestContext<TError>,
  opts: {
    method: 'GET'
    path: string
    maxBytes: number
    signal?: AbortSignal
    quietStatuses?: readonly number[]
  }
): Promise<IntegrationBinaryResponse> {
  const res = await sendIntegrationRequest(ctx, {
    method: opts.method,
    path: opts.path,
    expectJson: false,
    signal: opts.signal,
    accept: 'image/jpeg, image/png, image/webp, image/*',
    quietStatuses: opts.quietStatuses
  })

  const rawType = res.headers.get('content-type') ?? ''
  const contentType = rawType.split(';')[0].trim().toLowerCase()
  if (!contentType.startsWith('image/')) {
    await res.body?.cancel().catch(() => undefined)
    const msg = `${ctx.serviceName} returned non-image response (${contentType || 'unknown'}) on ${opts.method} ${opts.path}`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }

  const declaredLength = Number(res.headers.get('content-length'))
  if (Number.isFinite(declaredLength) && declaredLength > opts.maxBytes) {
    await res.body?.cancel().catch(() => undefined)
    const msg = `${ctx.serviceName} image exceeded max size on ${opts.method} ${opts.path}`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }

  const body = new Uint8Array(await res.arrayBuffer())
  if (body.byteLength === 0 || body.byteLength > opts.maxBytes) {
    const msg = `${ctx.serviceName} returned invalid image payload size (${body.byteLength} bytes) on ${opts.method} ${opts.path}`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }

  return { body, contentType }
}
