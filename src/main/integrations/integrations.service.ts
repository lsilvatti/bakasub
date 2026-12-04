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

function cloneConfig(config: IntegrationConfig): IntegrationConfig {
  return {
    enabled: config.enabled,
    url: config.url,
    pathMappings: config.pathMappings.map((m) => ({ from: m.from, to: m.to }))
  }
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
    return cloneConfig(config)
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
    const nextConfig: IntegrationConfig = {
      enabled: input.enabled ?? current.enabled,
      url: input.url ?? current.url,
      pathMappings:
        input.pathMappings !== undefined
          ? input.pathMappings.map((m) => ({ from: m.from, to: m.to }))
          : current.pathMappings.map((m) => ({ from: m.from, to: m.to }))
    }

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
