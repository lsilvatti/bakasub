import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationId, IntegrationNotifyAttempt } from '../../shared/ipc-contract'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { IntegrationsService } from '../integrations/integrations.service'
import { BazarrError, type BazarrClient } from '../integrations/bazarr-client'
import { JellyfinError, type JellyfinClient } from '../integrations/jellyfin-client'
import { RadarrError, type RadarrClient } from '../integrations/radarr-client'
import { SonarrError, type SonarrClient } from '../integrations/sonarr-client'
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
let jellyfin: {
  testConnection: ReturnType<typeof vi.fn>
  listLibraryFolders: ReturnType<typeof vi.fn>
  refreshAllLibraries: ReturnType<typeof vi.fn>
}
let bazarr: {
  testConnection: ReturnType<typeof vi.fn>
  readEmbeddedSubsSetting: ReturnType<typeof vi.fn>
}
let sonarr: {
  testConnection: ReturnType<typeof vi.fn>
  listRootFolders: ReturnType<typeof vi.fn>
  listTags: ReturnType<typeof vi.fn>
}
let radarr: {
  testConnection: ReturnType<typeof vi.fn>
  listRootFolders: ReturnType<typeof vi.fn>
  listTags: ReturnType<typeof vi.fn>
}
let onIntegrationChanged: ReturnType<typeof vi.fn<(id: IntegrationId) => void>>

let lastAttemptMock: ReturnType<
  typeof vi.fn<(id: IntegrationId) => IntegrationNotifyAttempt | null>
>

beforeEach(async () => {
  t = await openTestDatabase()
  const settings = new SettingsService(new SettingsRepository(t.db))
  const vault = await SecretVault.open(new SecretsRepository(t.db), null)
  service = new IntegrationsService(settings, vault)
  jellyfin = {
    testConnection: vi.fn(),
    listLibraryFolders: vi.fn(),
    refreshAllLibraries: vi.fn()
  }
  bazarr = {
    testConnection: vi.fn(),
    readEmbeddedSubsSetting: vi.fn()
  }
  sonarr = {
    testConnection: vi.fn(),
    listRootFolders: vi.fn(),
    listTags: vi.fn()
  }
  radarr = {
    testConnection: vi.fn(),
    listRootFolders: vi.fn(),
    listTags: vi.fn()
  }
  onIntegrationChanged = vi.fn<(id: IntegrationId) => void>()
  lastAttemptMock = vi
    .fn<(id: IntegrationId) => IntegrationNotifyAttempt | null>()
    .mockReturnValue(null)
  registry = new OperationRegistry(
    integrationOperations({
      integrations: service,
      jellyfin: jellyfin as unknown as JellyfinClient,
      bazarr: bazarr as unknown as BazarrClient,
      sonarr: sonarr as unknown as SonarrClient,
      radarr: radarr as unknown as RadarrClient,
      postJobLastAttempt: (id) => lastAttemptMock(id),
      onIntegrationChanged
    })
  )
})

afterEach(() => t.close())

describe('integrationOperations', () => {
  it('exposes list, get, set and clear-key through the standard IpcResult envelope', async () => {
    const initial = await runOperation(registry.find('integrations:list')!, undefined, ctx, log)
    expect(initial).toEqual({
      ok: true,
      data: {
        jellyfin: { enabled: false, url: '', pathMappings: [], hasKey: false },
        bazarr: { enabled: false, url: '', pathMappings: [], hasKey: false },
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

  it('exposes jellyfin test, folders and refresh operations and maps JellyfinError codes', async () => {
    jellyfin.testConnection.mockResolvedValue({ serverName: 'Main JF', version: '10.10.3' })
    jellyfin.listLibraryFolders.mockResolvedValue([{ name: 'Anime', locations: ['/media/anime'] }])
    jellyfin.refreshAllLibraries.mockResolvedValue(undefined)

    expect(
      await runOperation(registry.find('integrations:jellyfin-test')!, undefined, ctx, log)
    ).toEqual({
      ok: true,
      data: { serverName: 'Main JF', version: '10.10.3' }
    })

    expect(
      await runOperation(registry.find('integrations:jellyfin-folders')!, undefined, ctx, log)
    ).toEqual({
      ok: true,
      data: [{ name: 'Anime', locations: ['/media/anime'] }]
    })

    expect(
      await runOperation(registry.find('integrations:jellyfin-refresh')!, undefined, ctx, log)
    ).toEqual({
      ok: true,
      data: { refreshed: true }
    })

    const cases: Array<[JellyfinError, string]> = [
      [new JellyfinError('DISABLED', 'off'), 'JELLYFIN_DISABLED'],
      [new JellyfinError('UNCONFIGURED', 'missing'), 'JELLYFIN_UNCONFIGURED'],
      [new JellyfinError('UNAUTHORIZED', 'bad key', { status: 401 }), 'JELLYFIN_AUTH'],
      [new JellyfinError('UNREACHABLE', 'down'), 'JELLYFIN_UNREACHABLE'],
      [new JellyfinError('TIMEOUT', 'slow'), 'JELLYFIN_TIMEOUT'],
      [new JellyfinError('HTTP_502', 'bad gateway', { status: 502 }), 'JELLYFIN_HTTP']
    ]

    for (const [err, expectedCode] of cases) {
      jellyfin.testConnection.mockRejectedValueOnce(err)
      const res = await runOperation(
        registry.find('integrations:jellyfin-test')!,
        undefined,
        ctx,
        log
      )
      expect(res).toMatchObject({ ok: false, error: { code: expectedCode } })
    }

    // Accepts optional draft overrides, normalizes URL, rejects bad scheme, and redacts draft key
    const draftKey = 'jf_draft_op_secret_456'
    await expect(
      runOperation(
        registry.find('integrations:jellyfin-test')!,
        { url: 'http://draft:8096/', apiKey: draftKey },
        ctx,
        log
      )
    ).resolves.toEqual({ ok: true, data: { serverName: 'Main JF', version: '10.10.3' } })
    expect(jellyfin.testConnection).toHaveBeenLastCalledWith({
      url: 'http://draft:8096',
      apiKey: draftKey
    })

    await expect(
      runOperation(
        registry.find('integrations:jellyfin-test')!,
        { url: 'ftp://bad.local' },
        ctx,
        log
      )
    ).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })
  })

  it('exposes integrations:last-attempt and validates integration id', async () => {
    expect(
      await runOperation(registry.find('integrations:last-attempt')!, { id: 'jellyfin' }, ctx, log)
    ).toEqual({ ok: true, data: null })

    const attempt = {
      at: '2026-12-04T03:00:00.000Z',
      ok: false,
      count: 2,
      error: 'JELLYFIN_UNREACHABLE'
    }
    lastAttemptMock.mockReturnValueOnce(attempt)
    expect(
      await runOperation(registry.find('integrations:last-attempt')!, { id: 'jellyfin' }, ctx, log)
    ).toEqual({ ok: true, data: attempt })

    expect(
      await runOperation(registry.find('integrations:last-attempt')!, { id: 'nope' }, ctx, log)
    ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })
  })

  it('exposes integrations:bazarr-test with embeddedSubs fallback and maps BazarrError codes', async () => {
    bazarr.testConnection.mockResolvedValue({ version: '1.4.5' })
    bazarr.readEmbeddedSubsSetting.mockResolvedValue('disabled')

    expect(
      await runOperation(registry.find('integrations:bazarr-test')!, undefined, ctx, log)
    ).toEqual({
      ok: true,
      data: { version: '1.4.5', embeddedSubs: 'disabled' }
    })

    // Falls back to 'unknown' if settings endpoint fails while status succeeds.
    bazarr.readEmbeddedSubsSetting.mockRejectedValueOnce(new BazarrError('HTTP_404', 'not found'))
    expect(
      await runOperation(
        registry.find('integrations:bazarr-test')!,
        { url: 'http://draft:6767/', apiKey: 'bz_draft_key_123' },
        ctx,
        log
      )
    ).toEqual({
      ok: true,
      data: { version: '1.4.5', embeddedSubs: 'unknown' }
    })
    expect(bazarr.testConnection).toHaveBeenLastCalledWith({
      url: 'http://draft:6767',
      apiKey: 'bz_draft_key_123'
    })

    const cases: Array<[BazarrError, string]> = [
      [new BazarrError('DISABLED', 'off'), 'BAZARR_DISABLED'],
      [new BazarrError('UNCONFIGURED', 'missing'), 'BAZARR_UNCONFIGURED'],
      [new BazarrError('UNAUTHORIZED', 'bad key', { status: 401 }), 'BAZARR_AUTH'],
      [new BazarrError('UNREACHABLE', 'down'), 'BAZARR_UNREACHABLE'],
      [new BazarrError('TIMEOUT', 'slow'), 'BAZARR_TIMEOUT'],
      [new BazarrError('HTTP_502', 'bad gateway', { status: 502 }), 'BAZARR_HTTP']
    ]
    for (const [err, expectedCode] of cases) {
      bazarr.testConnection.mockRejectedValueOnce(err)
      const res = await runOperation(
        registry.find('integrations:bazarr-test')!,
        undefined,
        ctx,
        log
      )
      expect(res).toMatchObject({ ok: false, error: { code: expectedCode } })
    }
  })

  it('exposes integrations:sonarr-test, sonarr-folders, radarr-test, radarr-folders and maps errors', async () => {
    sonarr.testConnection.mockResolvedValue({ appName: 'Sonarr', version: '4.0.9.2244' })
    sonarr.listRootFolders.mockResolvedValue([
      { id: 1, path: '/tv', accessible: true, freeSpace: 1000 }
    ])
    sonarr.listTags.mockResolvedValue([{ id: 1, label: 'anime' }])
    radarr.testConnection.mockResolvedValue({ appName: 'Radarr', version: '5.14.0.9383' })
    radarr.listRootFolders.mockResolvedValue([
      { id: 1, path: '/movies', accessible: true, freeSpace: 2000 }
    ])
    radarr.listTags.mockResolvedValue([{ id: 2, label: 'kids' }])

    expect(
      await runOperation(
        registry.find('integrations:sonarr-test')!,
        { url: 'http://draft:8989/', apiKey: 'sn_draft_123' },
        ctx,
        log
      )
    ).toEqual({ ok: true, data: { appName: 'Sonarr', version: '4.0.9.2244' } })
    expect(sonarr.testConnection).toHaveBeenLastCalledWith({
      url: 'http://draft:8989',
      apiKey: 'sn_draft_123'
    })

    expect(
      await runOperation(registry.find('integrations:sonarr-folders')!, undefined, ctx, log)
    ).toEqual({ ok: true, data: [{ id: 1, path: '/tv', accessible: true, freeSpace: 1000 }] })

    expect(
      await runOperation(
        registry.find('integrations:sonarr-tags')!,
        { url: 'http://draft:8989/', apiKey: 'sn_tags_draft' },
        ctx,
        log
      )
    ).toEqual({ ok: true, data: [{ id: 1, label: 'anime' }] })
    expect(sonarr.listTags).toHaveBeenLastCalledWith({
      url: 'http://draft:8989',
      apiKey: 'sn_tags_draft'
    })

    expect(
      await runOperation(registry.find('integrations:radarr-test')!, undefined, ctx, log)
    ).toEqual({ ok: true, data: { appName: 'Radarr', version: '5.14.0.9383' } })

    expect(
      await runOperation(registry.find('integrations:radarr-folders')!, undefined, ctx, log)
    ).toEqual({ ok: true, data: [{ id: 1, path: '/movies', accessible: true, freeSpace: 2000 }] })

    expect(
      await runOperation(registry.find('integrations:radarr-tags')!, undefined, ctx, log)
    ).toEqual({ ok: true, data: [{ id: 2, label: 'kids' }] })

    const sonarrCases: Array<[SonarrError, string]> = [
      [new SonarrError('DISABLED', 'off'), 'SONARR_DISABLED'],
      [new SonarrError('UNCONFIGURED', 'missing'), 'SONARR_UNCONFIGURED'],
      [new SonarrError('UNAUTHORIZED', 'bad key', { status: 401 }), 'SONARR_AUTH'],
      [new SonarrError('UNREACHABLE', 'down'), 'SONARR_UNREACHABLE'],
      [new SonarrError('TIMEOUT', 'slow'), 'SONARR_TIMEOUT'],
      [new SonarrError('UNSUPPORTED_VERSION', 'old'), 'SONARR_UNSUPPORTED_VERSION'],
      [new SonarrError('HTTP_502', 'bad gateway', { status: 502 }), 'SONARR_HTTP']
    ]
    for (const [err, expectedCode] of sonarrCases) {
      sonarr.testConnection.mockRejectedValueOnce(err)
      const res = await runOperation(
        registry.find('integrations:sonarr-test')!,
        undefined,
        ctx,
        log
      )
      expect(res).toMatchObject({ ok: false, error: { code: expectedCode } })
    }

    const radarrCases: Array<[RadarrError, string]> = [
      [new RadarrError('DISABLED', 'off'), 'RADARR_DISABLED'],
      [new RadarrError('UNCONFIGURED', 'missing'), 'RADARR_UNCONFIGURED'],
      [new RadarrError('UNAUTHORIZED', 'bad key', { status: 401 }), 'RADARR_AUTH'],
      [new RadarrError('UNREACHABLE', 'down'), 'RADARR_UNREACHABLE'],
      [new RadarrError('TIMEOUT', 'slow'), 'RADARR_TIMEOUT'],
      [new RadarrError('UNSUPPORTED_VERSION', 'old'), 'RADARR_UNSUPPORTED_VERSION'],
      [new RadarrError('HTTP_502', 'bad gateway', { status: 502 }), 'RADARR_HTTP']
    ]
    for (const [err, expectedCode] of radarrCases) {
      radarr.testConnection.mockRejectedValueOnce(err)
      const res = await runOperation(
        registry.find('integrations:radarr-test')!,
        undefined,
        ctx,
        log
      )
      expect(res).toMatchObject({ ok: false, error: { code: expectedCode } })
    }
  })

  it('notifies onIntegrationChanged on set and clear-key', async () => {
    await runOperation(
      registry.find('integrations:set')!,
      { id: 'bazarr', enabled: true },
      ctx,
      log
    )
    await runOperation(registry.find('integrations:clear-key')!, { id: 'bazarr' }, ctx, log)
    expect(onIntegrationChanged.mock.calls).toEqual([['bazarr'], ['bazarr']])
  })
})
