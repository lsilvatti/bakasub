import { z } from 'zod'
import {
  INTEGRATION_URL_MAX_LENGTH,
  inspectIntegrationUrl,
  inspectMappingPattern,
  type IntegrationUrlInvalidReason
} from '../../shared/integration-validation'
import {
  INTEGRATION_IDS,
  type ArrTagLanguageRule,
  type IntegrationConfig,
  type IntegrationId,
  type IntegrationSetRequest,
  type PathMapping
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { canonicalTag } from '../media/languages'
import type { SecretKey } from '../settings/secret-vault'
import { MAX_MAPPING_PATH_LENGTH, mappingPrefixKey, normalizeMappingPath } from './path-mapping'

const MAX_PATH_MAPPINGS = 100
const MAX_TAG_RULES = 100

function urlErrorMessage(reason: IntegrationUrlInvalidReason): string {
  switch (reason) {
    case 'too_long':
      return `Integration URL exceeds ${INTEGRATION_URL_MAX_LENGTH} characters`
    case 'control_char':
      return 'Integration URL contains control characters'
    case 'scheme':
      return 'Integration URL must use http:// or https://'
    case 'credentials':
      return 'Integration URL must not contain credentials'
    case 'query_or_fragment':
      return 'Integration URL must not contain a query or fragment'
    case 'invalid':
      return 'Invalid integration URL'
  }
}

/**
 * Validates and normalizes an integration base URL:
 * - empty/whitespace-only string becomes `''` (unconfigured);
 * - only `http:` and `https:` are accepted;
 * - embedded credentials (`user:pass@`, `user@`, `:@`), query strings, fragments and control characters are rejected;
 * - trailing slashes are stripped.
 */
export function normalizeIntegrationUrl(raw: string): string {
  const result = inspectIntegrationUrl(raw)
  if (!result.ok) {
    throw new AppError('INVALID_INPUT', urlErrorMessage(result.reason))
  }
  return result.normalized
}

export const integrationIdSchema = z.enum(INTEGRATION_IDS)

export const integrationUrlSchema = z
  .string()
  .max(INTEGRATION_URL_MAX_LENGTH)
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
  .superRefine((mapping, ctx) => {
    const fromRes = inspectMappingPattern(mapping.from)
    const toRes = inspectMappingPattern(mapping.to)
    if (fromRes.ok && toRes.ok && toRes.parsed.wildcardCount > fromRes.parsed.wildcardCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'Target path mapping cannot contain more "*" wildcards than the source path'
      })
    }
  })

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

const canonicalTargetLangSchema = z
  .string()
  .trim()
  .min(1)
  .max(35)
  .transform((raw, ctx) => {
    const canonical = canonicalTag(raw)
    if (!canonical) {
      ctx.addIssue({
        code: 'custom',
        message: `Invalid target language tag: ${raw}`
      })
      return z.NEVER
    }
    return canonical
  })

export const arrTagLanguageRuleSchema: z.ZodType<ArrTagLanguageRule> = z
  .object({
    tagId: z.number().int().positive(),
    tagLabel: z.string().trim().min(1).max(100).optional(),
    targetLang: canonicalTargetLangSchema
  })
  .strict()
  .transform(({ tagId, tagLabel, targetLang }) => ({
    tagId,
    ...(tagLabel ? { tagLabel } : {}),
    targetLang
  }))

export const arrTagLanguageRulesSchema: z.ZodType<ArrTagLanguageRule[]> = z
  .array(arrTagLanguageRuleSchema)
  .max(MAX_TAG_RULES)
  .superRefine((rules, ctx) => {
    const seen = new Set<number>()
    for (let i = 0; i < rules.length; i++) {
      if (seen.has(rules[i].tagId)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'tagId'],
          message: `Duplicate tag rule for tag ID ${rules[i].tagId}`
        })
        return
      }
      seen.add(rules[i].tagId)
    }
  })

export function cloneIntegrationConfig(config: IntegrationConfig): IntegrationConfig {
  const out: IntegrationConfig = {
    enabled: config.enabled,
    url: config.url,
    pathMappings: config.pathMappings.map((m) => ({ from: m.from, to: m.to }))
  }
  if (typeof config.defaultTargetLang === 'string' && config.defaultTargetLang.length > 0) {
    out.defaultTargetLang = config.defaultTargetLang
  }
  if (config.tagTargetLangsEnabled === true) {
    out.tagTargetLangsEnabled = true
  }
  if (config.tagTargetLangs && config.tagTargetLangs.length > 0) {
    out.tagTargetLangs = config.tagTargetLangs.map((rule) => ({
      tagId: rule.tagId,
      ...(rule.tagLabel ? { tagLabel: rule.tagLabel } : {}),
      targetLang: rule.targetLang
    }))
  }
  return out
}

export const integrationConfigSchema: z.ZodType<IntegrationConfig> = z
  .object({
    enabled: z.boolean(),
    url: integrationUrlSchema,
    pathMappings: pathMappingsSchema,
    defaultTargetLang: canonicalTargetLangSchema.nullable().optional(),
    tagTargetLangsEnabled: z.boolean().optional(),
    tagTargetLangs: arrTagLanguageRulesSchema.optional()
  })
  .strict()
  .transform(cloneIntegrationConfig)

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
    defaultTargetLang: canonicalTargetLangSchema.nullable().optional(),
    tagTargetLangsEnabled: z.boolean().optional(),
    tagTargetLangs: arrTagLanguageRulesSchema.optional(),
    apiKey: integrationApiKeySchema.nullable().optional()
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.id !== 'sonarr' && input.id !== 'radarr') {
      if (
        input.defaultTargetLang !== undefined ||
        input.tagTargetLangsEnabled !== undefined ||
        input.tagTargetLangs !== undefined
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Target language and tag rules are only supported for Sonarr and Radarr'
        })
      }
    }
  })

export const integrationTestInputSchema = z
  .object({
    url: integrationUrlSchema.optional(),
    apiKey: integrationApiKeySchema.optional()
  })
  .strict()
  .optional()

export const jellyfinTestInputSchema = integrationTestInputSchema
export const bazarrTestInputSchema = integrationTestInputSchema
export const sonarrTestInputSchema = integrationTestInputSchema
export const radarrTestInputSchema = integrationTestInputSchema

export const DEFAULT_INTEGRATION_CONFIG: IntegrationConfig = {
  enabled: false,
  url: '',
  pathMappings: []
}

export type IntegrationSettingKey = `integrations.${IntegrationId}`

const SETTING_KEYS: Record<IntegrationId, IntegrationSettingKey> = {
  jellyfin: 'integrations.jellyfin',
  bazarr: 'integrations.bazarr',
  sonarr: 'integrations.sonarr',
  radarr: 'integrations.radarr'
}

const SECRET_KEYS: Record<IntegrationId, SecretKey> = {
  jellyfin: 'integrations.jellyfin.apiKey',
  bazarr: 'integrations.bazarr.apiKey',
  sonarr: 'integrations.sonarr.apiKey',
  radarr: 'integrations.radarr.apiKey'
}

export function integrationSettingKey(id: IntegrationId): IntegrationSettingKey {
  return SETTING_KEYS[id]
}

export function integrationSecretKey(id: IntegrationId): SecretKey {
  return SECRET_KEYS[id]
}
