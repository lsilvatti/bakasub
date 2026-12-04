import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { IntegrationsService } from '../integrations/integrations.service'
import { SecretVault } from '../settings/secret-vault'
import { SettingsService } from '../settings/settings.service'
import { integrationOperations } from './integrations.operations'
import { OperationRegistry } from './registry'
import { runOperation } from './run-operation'

const log = { warn: vi.fn(), error: vi.fn() }
const ctx = { files: {} as never }

let t: Awaited<ReturnType<typeof openTestDatabase>>
let registry: OperationRegistry
let service: IntegrationsService

beforeEach(async () => {
  t = await openTestDatabase()
  const settings = new SettingsService(new SettingsRepository(t.db))
  const vault = await SecretVault.open(new SecretsRepository(t.db), null)
  service = new IntegrationsService(settings, vault)
  registry = new OperationRegistry(integrationOperations({ integrations: service }))
})

afterEach(() => t.close())

describe('integrationOperations', () => {
  it('exposes list, get, set and clear-key through the standard IpcResult envelope', async () => {
    const initial = await runOperation(registry.find('integrations:list')!, undefined, ctx, log)
    expect(initial).toEqual({
      ok: true,
      data: {
        jellyfin: { enabled: false, url: '', pathMappings: [], hasKey: false },
        sonarr: { enabled: false, url: '', pathMappings: [], hasKey: false },
        radarr: { enabled: false, url: '', pathMappings: [], hasKey: false }
      }
    })

    const secret = 'jf_operation_secret_123'
    const updated = await runOperation(
      registry.find('integrations:set')!,
      {
        id: 'jellyfin',
        enabled: true,
        url: 'http://127.0.0.1:8096/',
        pathMappings: [{ from: '/media', to: '/jellyfin' }],
        apiKey: secret
      },
      ctx,
      log
    )
    expect(updated).toEqual({
      ok: true,
      data: {
        enabled: true,
        url: 'http://127.0.0.1:8096',
        pathMappings: [{ from: '/media', to: '/jellyfin' }],
        hasKey: true
      }
    })
    expect(JSON.stringify(updated)).not.toContain(secret)

    const fetched = await runOperation(
      registry.find('integrations:get')!,
      { id: 'jellyfin' },
      ctx,
      log
    )
    expect(fetched).toEqual(updated)
    expect(JSON.stringify(fetched)).not.toContain(secret)

    const cleared = await runOperation(
      registry.find('integrations:clear-key')!,
      { id: 'jellyfin' },
      ctx,
      log
    )
    expect(cleared).toEqual({
      ok: true,
      data: {
        enabled: true,
        url: 'http://127.0.0.1:8096',
        pathMappings: [{ from: '/media', to: '/jellyfin' }],
        hasKey: false
      }
    })
  })

  it('rejects bad URLs with INVALID_INPUT envelope', async () => {
    for (const url of [
      'ftp://bad.local',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'http://user:pass@localhost:8096'
    ]) {
      const res = await runOperation(
        registry.find('integrations:set')!,
        { id: 'sonarr', url },
        ctx,
        log
      )
      expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })
    }
  })
})
