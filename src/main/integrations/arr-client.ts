import { z } from 'zod'
import type {
  ArrRootFolder,
  ArrServerInfo,
  ArrTag,
  IntegrationConfig,
  IntegrationTestRequest
} from '../../shared/ipc-contract'
import type { AppErrorCode } from '../errors'
import type { ScopedLogger } from '../logging/logger'
import { MAX_ARTWORK_BYTES } from '../media-context/artwork-cache'
import { canonicalTag, toBcp47 } from '../media/languages'
import {
  ArrArtworkNotFoundError,
  arrUrlCacheHash,
  buildMediacoverCandidates,
  type ArrArtworkKind,
  type ArrKnownImageMap
} from './arr-artwork'
import type { ArrEmbeddedSubtitleDetail } from './arr-subtitles'
import {
  DEFAULT_INTEGRATION_TIMEOUT_MS,
  executeIntegrationBinaryRequest,
  executeIntegrationRequest,
  type IntegrationBinaryResponse,
  type IntegrationHttpErrorCode,
  type IntegrationRequestContext
} from './integration-http'

export const ARR_TIMEOUT_MS = DEFAULT_INTEGRATION_TIMEOUT_MS
export const ARR_CACHE_TTL_MS = 5 * 60 * 1000

export type ArrErrorCode = IntegrationHttpErrorCode | 'UNSUPPORTED_VERSION'
export type ArrServiceKind = 'Sonarr' | 'Radarr'

export class ArrClientError extends Error {
  readonly status?: number

  constructor(
    readonly code: ArrErrorCode,
    message: string,
    options?: { status?: number }
  ) {
    super(message)
    this.name = 'ArrClientError'
    this.status = options?.status
  }
}

export interface ArrClientOptions {
  getConfig: () => Promise<IntegrationConfig>
  getApiKey: () => Promise<string | null>
  fetch?: typeof fetch
  log?: Pick<ScopedLogger, 'error'>
  timeoutMs?: number
  cacheTtlMs?: number
  now?: () => number
}

const EXTRA_ISO_639_2: Readonly<Record<string, string>> = {
  afr: 'af',
  alb: 'sq',
  sqi: 'sq',
  baq: 'eu',
  eus: 'eu',
  bos: 'bs',
  cym: 'cy',
  wel: 'cy',
  glg: 'gl',
  ice: 'is',
  isl: 'is',
  mac: 'mk',
  mkd: 'mk',
  pob: 'pt-BR'
}

const KNOWN_DISPLAY_CODES = [
  'af',
  'ar',
  'bg',
  'bs',
  'ca',
  'cs',
  'cy',
  'da',
  'de',
  'el',
  'en',
  'en-GB',
  'en-US',
  'es',
  'es-419',
  'et',
  'eu',
  'fa',
  'fi',
  'fil',
  'fr',
  'fr-CA',
  'gl',
  'he',
  'hi',
  'hr',
  'hu',
  'id',
  'is',
  'it',
  'ja',
  'ko',
  'lt',
  'lv',
  'mk',
  'ms',
  'nb',
  'nl',
  'no',
  'pl',
  'pt',
  'pt-BR',
  'pt-PT',
  'ro',
  'ru',
  'sk',
  'sl',
  'sq',
  'sr',
  'sv',
  'th',
  'tl',
  'tr',
  'uk',
  'vi',
  'zh',
  'zh-CN',
  'zh-Hans',
  'zh-Hant',
  'zh-TW'
] as const

const ENGLISH_NAME_TO_TAG: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>()
  try {
    const display = new Intl.DisplayNames(['en'], { type: 'language' })
    for (const code of KNOWN_DISPLAY_CODES) {
      const name = display.of(code)
      if (name) map.set(name.toLowerCase(), code)
    }
  } catch {
    // Fallback below still covers common aliases if Intl.DisplayNames is unavailable.
  }
  const aliases: Array<[string, string]> = [
    ['brazilian portuguese', 'pt-BR'],
    ['portuguese (brazil)', 'pt-BR'],
    ['portuguese (portugal)', 'pt-PT'],
    ['chinese (simplified)', 'zh-Hans'],
    ['chinese (traditional)', 'zh-Hant'],
    ['latin american spanish', 'es-419'],
    ['english', 'en'],
    ['japanese', 'ja'],
    ['portuguese', 'pt'],
    ['spanish', 'es'],
    ['french', 'fr'],
    ['german', 'de'],
    ['italian', 'it'],
    ['korean', 'ko'],
    ['chinese', 'zh'],
    ['russian', 'ru'],
    ['arabic', 'ar']
  ]
  for (const [name, code] of aliases) {
    if (!map.has(name)) map.set(name, code)
  }
  return map
})()

const IGNORED_LANG_TOKENS = new Set(['', 'und', 'mul', 'zxx', 'mis', 'unknown', 'none', 'n/a'])
const BCP47_SHORT_RE = /^[a-z]{2}(?:-[a-z0-9]{2,8})*$/i

export function normalizeArrLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (IGNORED_LANG_TOKENS.has(lower)) return null

  const fromIso = toBcp47(lower) ?? EXTRA_ISO_639_2[lower]
  if (fromIso) return fromIso

  const fromName = ENGLISH_NAME_TO_TAG.get(lower)
  if (fromName) return fromName

  const hyphenated = trimmed.replace(/_/g, '-')
  if (BCP47_SHORT_RE.test(hyphenated)) {
    const tag = canonicalTag(hyphenated)
    if (tag) return tag
  }
  return null
}

export function parseArrMediaLanguages(
  raw: string | null | undefined,
  streams?: readonly { language?: string | null }[] | null
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const push = (token: string | null | undefined): void => {
    const normalized = normalizeArrLanguage(token)
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized)
      out.push(normalized)
    }
  }

  if (streams && streams.length > 0) {
    for (const stream of streams) {
      push(stream.language)
    }
  }
  if (out.length === 0 && raw) {
    for (const part of raw.split(/[/,|;]/)) {
      push(part)
    }
  }
  return out
}

export interface ArrSubtitleStreamInput {
  language?: string | null
  forced?: boolean | null
  hearingImpaired?: boolean | null
}

const embeddedSubtitleDetailsMap = new WeakMap<object, readonly ArrEmbeddedSubtitleDetail[]>()

/** Attaches parsed embedded subtitle track flags to a DTO without altering enumerable fields. */
export function attachEmbeddedSubtitleDetails<T extends object>(
  target: T,
  details: readonly ArrEmbeddedSubtitleDetail[]
): T {
  embeddedSubtitleDetailsMap.set(target, details)
  return target
}

/** Reads attached embedded subtitle details, falling back to `embeddedSubtitles` with `forced: false`. */
export function getEmbeddedSubtitleDetails(
  target: object & { embeddedSubtitles: readonly string[] }
): readonly ArrEmbeddedSubtitleDetail[] {
  return (
    embeddedSubtitleDetailsMap.get(target) ??
    target.embeddedSubtitles.map((language) => ({ language, forced: false, sdh: false }))
  )
}

/**
 * Normalizes embedded subtitle tracks from `mediaInfo.subtitleStreams` (preserving `forced`/`sdh`
 * when all tracks of a language are forced) with fallback to `mediaInfo.subtitles`.
 */
export function parseArrEmbeddedSubtitleDetails(
  raw: string | null | undefined,
  streams?: readonly ArrSubtitleStreamInput[] | null
): ArrEmbeddedSubtitleDetail[] {
  if (streams && streams.length > 0) {
    const byLang = new Map<
      string,
      { hasNonForced: boolean; allNonForcedSdh: boolean; allForcedSdh: boolean }
    >()
    for (const stream of streams) {
      const lang = normalizeArrLanguage(stream.language)
      if (!lang) continue
      const forced = Boolean(stream.forced)
      const sdh = Boolean(stream.hearingImpaired)
      const prev = byLang.get(lang)
      if (!prev) {
        byLang.set(lang, {
          hasNonForced: !forced,
          allNonForcedSdh: !forced ? sdh : true,
          allForcedSdh: forced ? sdh : true
        })
      } else {
        if (!forced) {
          prev.hasNonForced = true
          if (!sdh) prev.allNonForcedSdh = false
        } else if (!sdh) {
          prev.allForcedSdh = false
        }
      }
    }
    if (byLang.size > 0) {
      return [...byLang.entries()].map(([language, info]) => ({
        language,
        forced: !info.hasNonForced,
        sdh: info.hasNonForced ? info.allNonForcedSdh : info.allForcedSdh
      }))
    }
  }

  return parseArrMediaLanguages(raw).map((language) => ({
    language,
    forced: false,
    sdh: false
  }))
}

export function parseArrMajorVersion(version: string): number | null {
  const match = /^\s*v?(\d+)(?:\.|$)/i.exec(version)
  if (!match) return null
  const major = Number(match[1])
  return Number.isInteger(major) ? major : null
}

export function arrConfigSignature(config: IntegrationConfig): string {
  return `${config.url.trim()}\0${JSON.stringify(config.pathMappings)}`
}

export function mapArrAppErrorCode(prefix: 'SONARR' | 'RADARR', err: ArrClientError): AppErrorCode {
  switch (err.code) {
    case 'DISABLED':
      return `${prefix}_DISABLED`
    case 'UNCONFIGURED':
      return `${prefix}_UNCONFIGURED`
    case 'UNAUTHORIZED':
      return `${prefix}_AUTH`
    case 'UNREACHABLE':
      return `${prefix}_UNREACHABLE`
    case 'TIMEOUT':
      return `${prefix}_TIMEOUT`
    case 'UNSUPPORTED_VERSION':
      return `${prefix}_UNSUPPORTED_VERSION`
    default:
      return `${prefix}_HTTP`
  }
}

interface CacheEntry {
  value: unknown
  expiresAt: number
  sig: string
}

/** Per-integration in-memory TTL cache keyed by entry name and invalidated on config mismatch. */
export class ArrMemoryCache {
  private readonly entries = new Map<string, CacheEntry>()

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number
  ) {}

  get<T>(key: string, sig: string): T | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (entry.sig !== sig || this.now() >= entry.expiresAt) {
      this.entries.delete(key)
      return undefined
    }
    return (Array.isArray(entry.value) ? [...entry.value] : entry.value) as T
  }

  set<T>(key: string, sig: string, value: T): void {
    if (this.ttlMs <= 0) return
    const stored = Array.isArray(value) ? [...value] : value
    this.entries.set(key, {
      value: stored,
      expiresAt: this.now() + this.ttlMs,
      sig
    })
  }

  /**
   * Rewrites a live entry in place, keeping its expiry. No-op when the entry is missing, stale or
   * belongs to another config signature (the next full fetch rebuilds it).
   */
  patch<T>(key: string, sig: string, update: (value: T) => T): void {
    const current = this.get<T>(key, sig)
    if (current === undefined) return
    const entry = this.entries.get(key)!
    const next = update(current)
    entry.value = Array.isArray(next) ? [...next] : next
  }

  delete(key: string): void {
    this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }
}

const systemStatusSchema = z.looseObject({
  appName: z.string().optional(),
  version: z.string()
})

const legacyStatusSchema = z.looseObject({
  version: z.string()
})

const rootFoldersSchema = z.array(
  z.looseObject({
    id: z.number().int(),
    path: z.string().nullish(),
    accessible: z.boolean().optional(),
    freeSpace: z.number().nullable().optional()
  })
)

const tagsSchema = z.array(
  z.looseObject({
    id: z.number().int(),
    label: z.string().nullish()
  })
)

export const arrImageListSchema = z
  .array(
    z.looseObject({
      coverType: z.string().nullish(),
      url: z.string().nullish()
    })
  )
  .nullish()

/** In-memory registry of known item IDs and cover filenames for safe mediacover lookup. */
export class ArrKnownArtworkIndex {
  private state: { sig: string; byId: Map<number, ArrKnownImageMap> } | null = null

  replace(sig: string, byId: Map<number, ArrKnownImageMap>): void {
    this.state = { sig, byId }
  }

  /** Updates (or removes, with `null`) one ID without touching the others. */
  upsert(sig: string, id: number, images: ArrKnownImageMap | null): void {
    if (!this.state || this.state.sig !== sig) {
      if (!images) return
      this.state = { sig, byId: new Map() }
    }
    if (images) this.state.byId.set(id, images)
    else this.state.byId.delete(id)
  }

  get(sig: string, id: number, kind: ArrArtworkKind): string | null {
    if (!this.state || this.state.sig !== sig) return null
    return this.state.byId.get(id)?.[kind] ?? null
  }

  clear(): void {
    this.state = null
  }
}

export interface ArrBaseContext<TError extends ArrClientError> {
  serviceName: ArrServiceKind
  options: ArrClientOptions
  fetch: typeof fetch
  log: Pick<ScopedLogger, 'error'>
  timeoutMs: number
  cache: ArrMemoryCache
  knownArtwork?: ArrKnownArtworkIndex
  createError: (code: ArrErrorCode, message: string, options?: { status?: number }) => TError
}

export async function requireEnabledArrConfig<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>
): Promise<IntegrationConfig> {
  const config = await ctx.options.getConfig()
  if (!config.enabled) {
    ctx.cache.clear()
    ctx.knownArtwork?.clear()
    throw ctx.createError('DISABLED', `${ctx.serviceName} integration is disabled`)
  }
  return config
}

function buildArrRequestContext<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  opts: { config: IntegrationConfig; urlOverride?: string; apiKeyOverride?: string }
): IntegrationRequestContext<TError> {
  return {
    serviceName: ctx.serviceName,
    config: opts.config,
    getApiKey: ctx.options.getApiKey,
    urlOverride: opts.urlOverride,
    apiKeyOverride: opts.apiKeyOverride,
    authHeaders: (apiKey: string) => ({ 'X-Api-Key': apiKey }),
    fetch: ctx.fetch,
    log: ctx.log,
    timeoutMs: ctx.timeoutMs,
    createError: (code, message, errOpts) => ctx.createError(code, message, errOpts)
  }
}

export function executeArrRequest<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  method: 'GET' | 'POST',
  path: string,
  opts: {
    config: IntegrationConfig
    urlOverride?: string
    apiKeyOverride?: string
    body?: unknown
    expectJson: boolean
    signal?: AbortSignal
  }
): Promise<unknown> {
  return executeIntegrationRequest(buildArrRequestContext(ctx, opts), {
    method,
    path,
    body: opts.body,
    expectJson: opts.expectJson,
    signal: opts.signal
  })
}

export async function getArrKnownArtwork<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  id: number,
  kind: ArrArtworkKind
): Promise<{ urlHash: string; candidates: string[] } | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const config = await ctx.options.getConfig()
  if (!config.enabled) {
    ctx.cache.clear()
    ctx.knownArtwork?.clear()
    return null
  }
  const baseFile = ctx.knownArtwork?.get(arrConfigSignature(config), id, kind)
  if (!baseFile) return null
  return {
    urlHash: arrUrlCacheHash(config.url),
    candidates: buildMediacoverCandidates(kind, baseFile)
  }
}

export async function fetchArrMediacover<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  id: number,
  candidates: readonly string[],
  signal?: AbortSignal
): Promise<IntegrationBinaryResponse> {
  const config = await requireEnabledArrConfig(ctx)
  const reqCtx = buildArrRequestContext(ctx, { config })
  for (const candidate of candidates) {
    try {
      return await executeIntegrationBinaryRequest(reqCtx, {
        method: 'GET',
        path: `/api/v3/mediacover/${id}/${candidate}`,
        maxBytes: MAX_ARTWORK_BYTES,
        signal,
        quietStatuses: [404]
      })
    } catch (err) {
      if (err instanceof ArrClientError && err.code === 'HTTP_404') continue
      throw err
    }
  }
  throw new ArrArtworkNotFoundError(
    `${ctx.serviceName} mediacover not found for id=${id} (${candidates.join(', ')})`
  )
}

function unsupportedVersionError<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  version?: string
): TError {
  const detail = version ? ` (detected ${version})` : ''
  const msg = `${ctx.serviceName} version${detail} does not support API v3 (${ctx.serviceName} v3 or newer is required)`
  ctx.log.error(msg)
  return ctx.createError('UNSUPPORTED_VERSION', msg)
}

export async function testArrConnection<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  overrides?: IntegrationTestRequest,
  signal?: AbortSignal
): Promise<ArrServerInfo> {
  const config = await requireEnabledArrConfig(ctx)
  let body: unknown
  try {
    body = await executeArrRequest(ctx, 'GET', '/api/v3/system/status', {
      config,
      urlOverride: overrides?.url,
      apiKeyOverride: overrides?.apiKey,
      expectJson: true,
      signal
    })
  } catch (err) {
    if (err instanceof ArrClientError && err.code === 'HTTP_404') {
      // Sonarr v2 and Radarr v0.2 only expose /api/system/status without /v3.
      const legacy = await executeArrRequest(ctx, 'GET', '/api/system/status', {
        config,
        urlOverride: overrides?.url,
        apiKeyOverride: overrides?.apiKey,
        expectJson: true,
        signal
      }).catch(() => null)
      const legacyParsed = legacyStatusSchema.safeParse(legacy)
      if (legacyParsed.success) {
        const legacyVersion = legacyParsed.data.version.trim()
        const major = parseArrMajorVersion(legacyVersion)
        if (major !== null && major < 3) {
          throw unsupportedVersionError(ctx, legacyVersion)
        }
      }
    }
    throw err
  }

  const parsed = systemStatusSchema.safeParse(body)
  const version = parsed.success ? parsed.data.version.trim() : ''
  if (!parsed.success || !version) {
    const msg = `${ctx.serviceName} returned an unexpected /api/v3/system/status response`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }

  const major = parseArrMajorVersion(version)
  if (major === null || major < 3) {
    throw unsupportedVersionError(ctx, version)
  }

  const appName = parsed.data.appName?.trim() || ctx.serviceName
  return { appName, version }
}

export async function listArrRootFolders<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  overrides?: IntegrationTestRequest,
  signal?: AbortSignal
): Promise<ArrRootFolder[]> {
  const config = await requireEnabledArrConfig(ctx)
  const body = await executeArrRequest(ctx, 'GET', '/api/v3/rootfolder', {
    config,
    urlOverride: overrides?.url,
    apiKeyOverride: overrides?.apiKey,
    expectJson: true,
    signal
  })
  const parsed = rootFoldersSchema.safeParse(body)
  if (!parsed.success) {
    const msg = `${ctx.serviceName} returned an unexpected /api/v3/rootfolder response`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }
  return parsed.data.flatMap((folder) => {
    const path = folder.path?.trim() ?? ''
    if (folder.id <= 0 || !path) return []
    return [
      {
        id: folder.id,
        path,
        accessible: folder.accessible ?? true,
        freeSpace: folder.freeSpace ?? null
      }
    ]
  })
}

export async function listArrTags<TError extends ArrClientError>(
  ctx: ArrBaseContext<TError>,
  overrides?: IntegrationTestRequest,
  signal?: AbortSignal
): Promise<ArrTag[]> {
  const config = await requireEnabledArrConfig(ctx)
  const body = await executeArrRequest(ctx, 'GET', '/api/v3/tag', {
    config,
    urlOverride: overrides?.url,
    apiKeyOverride: overrides?.apiKey,
    expectJson: true,
    signal
  })
  const parsed = tagsSchema.safeParse(body)
  if (!parsed.success) {
    const msg = `${ctx.serviceName} returned an unexpected /api/v3/tag response`
    ctx.log.error(msg)
    throw ctx.createError('UNREACHABLE', msg)
  }
  return parsed.data
    .flatMap((tag) => {
      const label = tag.label?.trim() ?? ''
      if (tag.id <= 0 || !label) return []
      return [{ id: tag.id, label }]
    })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
}

/**
 * Resolves the effective target language for a scanned Sonarr/Radarr item:
 * 1) When tag overrides are enabled, the first rule in `tagTargetLangs` matching `itemTags`;
 * 2) Otherwise the integration's `defaultTargetLang`;
 * 3) Otherwise BakaSub's global `translation.defaultTargetLang`.
 */
export function resolveArrTargetLang(
  config: Pick<IntegrationConfig, 'defaultTargetLang' | 'tagTargetLangsEnabled' | 'tagTargetLangs'>,
  itemTags: readonly number[] | undefined,
  globalDefaultTargetLang: string | null
): string | null {
  if (config.tagTargetLangsEnabled && config.tagTargetLangs?.length && itemTags?.length) {
    const tagSet = new Set(itemTags)
    for (const rule of config.tagTargetLangs) {
      if (tagSet.has(rule.tagId)) return rule.targetLang
    }
  }
  return config.defaultTargetLang ?? globalDefaultTargetLang
}
