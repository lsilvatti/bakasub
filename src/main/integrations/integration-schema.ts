import { z } from 'zod'
import {
  INTEGRATION_IDS,
  type IntegrationConfig,
  type IntegrationId,
  type IntegrationSetRequest,
  type PathMapping
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { SecretKey } from '../settings/secret-vault'
import { MAX_MAPPING_PATH_LENGTH, mappingPrefixKey, normalizeMappingPath } from './path-mapping'

const MAX_URL_LENGTH = 2048
const MAX_PATH_MAPPINGS = 100

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * Validates and normalizes an integration base URL:
 * - empty/whitespace-only string becomes `''` (unconfigured);
 * - only `http:` and `https:` are accepted;
 * - embedded credentials (`user:pass@`, `user@`, `:@`), query strings, fragments and control characters are rejected;
 * - trailing slashes are stripped.
 */
export function normalizeIntegrationUrl(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new AppError('INVALID_INPUT', `Integration URL exceeds ${MAX_URL_LENGTH} characters`)
  }
  if (hasControlChar(trimmed)) {
    throw new AppError('INVALID_INPUT', 'Integration URL contains control characters')
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new AppError('INVALID_INPUT', 'Integration URL must use http:// or https://')
  }
  const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3)
  const authority = afterScheme.split(/[/?#]/, 1)[0]
  if (!authority || authority.includes('@')) {
    throw new AppError('INVALID_INPUT', 'Integration URL must not contain credentials')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new AppError('INVALID_INPUT', 'Invalid integration URL')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError('INVALID_INPUT', 'Integration URL must use http or https')
  }
  if (parsed.username !== '' || parsed.password !== '' || !parsed.hostname) {
    throw new AppError('INVALID_INPUT', 'Integration URL must not contain credentials')
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new AppError('INVALID_INPUT', 'Integration URL must not contain a query or fragment')
  }

  return parsed.origin + parsed.pathname.replace(/\/+$/, '')
}

export const integrationIdSchema = z.enum(INTEGRATION_IDS)

export const integrationUrlSchema = z
  .string()
  .max(MAX_URL_LENGTH)
  .transform((raw, ctx) => {
    try {
      return normalizeIntegrationUrl(raw)
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        message: err instanceof Error ? err.message : 'Invalid integration URL'
      })
      return z.NEVER
    }
  })

const mappingPathSchema = z
  .string()
  .max(MAX_MAPPING_PATH_LENGTH)
  .transform((raw, ctx) => {
    try {
      return normalizeMappingPath(raw)
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        message: err instanceof Error ? err.message : 'Invalid path mapping'
      })
      return z.NEVER
    }
  })

export const pathMappingSchema: z.ZodType<PathMapping> = z
  .object({
    from: mappingPathSchema,
    to: mappingPathSchema
  })
  .strict()

export const pathMappingsSchema: z.ZodType<PathMapping[]> = z
  .array(pathMappingSchema)
  .max(MAX_PATH_MAPPINGS)
  .superRefine((mappings, ctx) => {
    const seen = new Set<string>()
    for (let i = 0; i < mappings.length; i++) {
      const key = mappingPrefixKey(mappings[i].from)
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'from'],
          message: `Duplicate path mapping "from" prefix: ${mappings[i].from}`
        })
        return
      }
      seen.add(key)
    }
  })

export const integrationConfigSchema: z.ZodType<IntegrationConfig> = z
  .object({
    enabled: z.boolean(),
    url: integrationUrlSchema,
    pathMappings: pathMappingsSchema
  })
  .strict()

export const integrationApiKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(
    /^[\x21\x23-\x7e]+$/,
    'API key must contain only printable ASCII characters without spaces or quotes'
  )

export const integrationSetInputSchema: z.ZodType<IntegrationSetRequest> = z
  .object({
    id: integrationIdSchema,
    enabled: z.boolean().optional(),
    url: integrationUrlSchema.optional(),
    pathMappings: pathMappingsSchema.optional(),
    apiKey: integrationApiKeySchema.nullable().optional()
  })
  .strict()

export const DEFAULT_INTEGRATION_CONFIG: IntegrationConfig = {
  enabled: false,
  url: '',
  pathMappings: []
}

export type IntegrationSettingKey = `integrations.${IntegrationId}`

const SETTING_KEYS: Record<IntegrationId, IntegrationSettingKey> = {
  jellyfin: 'integrations.jellyfin',
  sonarr: 'integrations.sonarr',
  radarr: 'integrations.radarr'
}

const SECRET_KEYS: Record<IntegrationId, SecretKey> = {
  jellyfin: 'integrations.jellyfin.apiKey',
  sonarr: 'integrations.sonarr.apiKey',
  radarr: 'integrations.radarr.apiKey'
}

export function integrationSettingKey(id: IntegrationId): IntegrationSettingKey {
  return SETTING_KEYS[id]
}

export function integrationSecretKey(id: IntegrationId): SecretKey {
  return SECRET_KEYS[id]
}
