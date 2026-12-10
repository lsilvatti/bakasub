import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { ApiKeyStatus, DashboardKeyStatus } from '../../shared/ipc-contract'
import type { FreeQuota } from '../llm/free-quota'
import { redactor } from '../logging/secrets'
import { PUBLIC_SETTING_KEYS, type PreferencesService } from '../settings/preferences.service'
import type { SecretVault } from '../settings/secret-vault'
import { defineOperation, type AnyOperation } from './operation'

const apiKeyInput = z.object({
  // No strict prefix check (OpenRouter may change prefixes); only length bounds and printable ASCII.
  apiKey: z
    .string()
    .trim()
    .min(8)
    .max(512)
    .regex(/^[\x21-\x7e]+$/)
})

export function settingsOperations(deps: {
  vault: SecretVault
  preferences: PreferencesService
  /** Free quota is tied to the API key's account; changing the key invalidates the `GET /key` cache. */
  freeQuota: Pick<FreeQuota, 'invalidate'>
  /** Validates the key against OpenRouter before saving (`LLM_AUTH`, `NETWORK`). */
  validateApiKey: (key: string) => Promise<unknown>
}): AnyOperation[] {
  const status = async (): Promise<ApiKeyStatus> => ({
    present: await deps.vault.has('openrouter.apiKey'),
    protection: deps.vault.protection
  })
  const dashboardStatus = async (): Promise<DashboardKeyStatus> => ({
    present: await deps.vault.has('server.apiKey')
  })
  return [
    defineOperation('settings:set-api-key', {
      input: apiKeyInput,
      handle: async ({ apiKey }) => {
        // Register for redaction before the request in case a network error echoes the key in logs.
        redactor.add(apiKey)
        await deps.validateApiKey(apiKey)
        await deps.vault.set('openrouter.apiKey', apiKey)
        deps.freeQuota.invalidate()
        return status()
      }
    }),
    defineOperation('settings:clear-api-key', {
      handle: async () => {
        await deps.vault.delete('openrouter.apiKey')
        deps.freeQuota.invalidate()
        return status()
      }
    }),
    defineOperation('settings:api-key-status', { handle: status }),
    defineOperation('settings:dashboard-key-status', { handle: dashboardStatus }),
    defineOperation('settings:rotate-dashboard-key', {
      handle: async () => {
        const key = `bsk_${randomBytes(24).toString('base64url')}`
        redactor.add(key)
        await deps.vault.set('server.apiKey', key)
        return { present: true as const, key }
      }
    }),
    defineOperation('settings:clear-dashboard-key', {
      handle: async () => {
        await deps.vault.delete('server.apiKey')
        return dashboardStatus()
      }
    }),
    defineOperation('settings:get', { handle: () => deps.preferences.snapshot() }),
    defineOperation('settings:update', {
      // Unconstrained here: per-key validation (and rejection of internal keys) is handled by PreferencesService.
      input: z.record(z.string(), z.unknown()),
      handle: (patch) => deps.preferences.update(patch)
    }),
    defineOperation('settings:reset', {
      input: z.object({ keys: z.array(z.enum(PUBLIC_SETTING_KEYS)).min(1).max(50) }),
      handle: ({ keys }) => deps.preferences.reset(keys)
    })
  ]
}
