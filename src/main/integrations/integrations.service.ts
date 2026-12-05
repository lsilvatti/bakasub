import {
  INTEGRATION_IDS,
  type IntegrationConfig,
  type IntegrationId,
  type IntegrationSetRequest,
  type IntegrationsMap,
  type IntegrationState
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { redactor } from '../logging/secrets'
import type { SecretVault } from '../settings/secret-vault'
import type { SettingsService } from '../settings/settings.service'
import {
  cloneIntegrationConfig,
  integrationIdSchema,
  integrationSecretKey,
  integrationSetInputSchema,
  integrationSettingKey
} from './integration-schema'

function parseId(id: IntegrationId): IntegrationId {
  const parsed = integrationIdSchema.safeParse(id)
  if (!parsed.success) {
    throw new AppError('INVALID_INPUT', `Unknown integration: ${String(id)}`)
  }
  return parsed.data
}

/**
 * Manages per-integration configuration (`SettingsService`) and write-only API keys
 * (`SecretVault`). Never returns secret values to public readers.
 */
export class IntegrationsService {
  constructor(
    private readonly settings: Pick<SettingsService, 'get' | 'set'>,
    private readonly vault: Pick<SecretVault, 'has' | 'set' | 'delete' | 'get'>,
    private readonly onSecret: (secret: string) => void = (secret) => redactor.add(secret)
  ) {}

  async getConfig(id: IntegrationId): Promise<IntegrationConfig> {
    const validId = parseId(id)
    const config = await this.settings.get(integrationSettingKey(validId))
    return cloneIntegrationConfig(config)
  }

  async get(id: IntegrationId): Promise<IntegrationState> {
    const validId = parseId(id)
    const [config, hasKey] = await Promise.all([
      this.getConfig(validId),
      this.vault.has(integrationSecretKey(validId))
    ])
    return { ...config, hasKey }
  }

  async list(): Promise<IntegrationsMap> {
    const entries = await Promise.all(
      INTEGRATION_IDS.map(async (id) => [id, await this.get(id)] as const)
    )
    return Object.fromEntries(entries) as IntegrationsMap
  }

  async set(rawInput: IntegrationSetRequest): Promise<IntegrationState> {
    const parsed = integrationSetInputSchema.safeParse(rawInput)
    if (!parsed.success) {
      throw new AppError('INVALID_INPUT', parsed.error.issues[0]?.message ?? parsed.error.message)
    }
    const input = parsed.data
    const settingKey = integrationSettingKey(input.id)
    const secretKey = integrationSecretKey(input.id)

    const current = await this.settings.get(settingKey)
    const nextDefaultTargetLang =
      input.defaultTargetLang !== undefined ? input.defaultTargetLang : current.defaultTargetLang
    const nextTagTargetLangsEnabled =
      input.tagTargetLangsEnabled !== undefined
        ? input.tagTargetLangsEnabled
        : current.tagTargetLangsEnabled
    const nextTagTargetLangs =
      input.tagTargetLangs !== undefined ? input.tagTargetLangs : current.tagTargetLangs

    const langsToValidate: string[] = []
    if (typeof input.defaultTargetLang === 'string') {
      langsToValidate.push(input.defaultTargetLang)
    }
    if (input.tagTargetLangs !== undefined) {
      for (const rule of input.tagTargetLangs) langsToValidate.push(rule.targetLang)
    } else if (input.tagTargetLangsEnabled === true && nextTagTargetLangs) {
      for (const rule of nextTagTargetLangs) langsToValidate.push(rule.targetLang)
    }
    if (langsToValidate.length > 0) {
      const favorites = new Set(await this.settings.get('translation.targetLangs'))
      for (const lang of langsToValidate) {
        if (!favorites.has(lang)) {
          throw new AppError(
            'INVALID_INPUT',
            `Target language ${lang} must be in favorite target languages`
          )
        }
      }
    }

    const nextConfig = cloneIntegrationConfig({
      enabled: input.enabled ?? current.enabled,
      url: input.url ?? current.url,
      pathMappings: input.pathMappings ?? current.pathMappings,
      defaultTargetLang: nextDefaultTargetLang,
      tagTargetLangsEnabled: nextTagTargetLangsEnabled,
      tagTargetLangs: nextTagTargetLangs
    })

    await this.settings.set(settingKey, nextConfig)

    if (input.apiKey === null) {
      await this.vault.delete(secretKey)
    } else if (typeof input.apiKey === 'string') {
      this.onSecret(input.apiKey)
      await this.vault.set(secretKey, input.apiKey)
    }

    const hasKey = await this.vault.has(secretKey)
    return { ...nextConfig, hasKey }
  }

  async clearKey(id: IntegrationId): Promise<IntegrationState> {
    const validId = parseId(id)
    await this.vault.delete(integrationSecretKey(validId))
    return this.get(validId)
  }

  /** Main/server-only accessor for HTTP clients; never exposed over IPC or public HTTP. */
  async getApiKey(id: IntegrationId): Promise<string | null> {
    const validId = parseId(id)
    return this.vault.get(integrationSecretKey(validId))
  }
}
