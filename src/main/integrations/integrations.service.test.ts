import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { AppError } from '../errors'
import { SecretVault, type SafeStorageLike } from '../settings/secret-vault'
import { SettingsService } from '../settings/settings.service'
import { IntegrationsService } from './integrations.service'

function fakeSafe(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s) => Buffer.concat([Buffer.from('OS:'), Buffer.from(s, 'utf8').reverse()]),
    decryptString: (b) => Buffer.from(b.subarray(3)).reverse().toString('utf8')
  }
}

let t: Awaited<ReturnType<typeof openTestDatabase>>
let settings: SettingsService
let service: IntegrationsService
let vault: SecretVault
let onSecret: ReturnType<typeof vi.fn<(secret: string) => void>>

beforeEach(async () => {
  t = await openTestDatabase()
  settings = new SettingsService(new SettingsRepository(t.db))
  vault = await SecretVault.open(new SecretsRepository(t.db), fakeSafe())
  onSecret = vi.fn<(secret: string) => void>()
  service = new IntegrationsService(settings, vault, onSecret)
})

afterEach(() => t.close())

describe('IntegrationsService', () => {
  it('returns disabled defaults with empty pathMappings and hasKey: false', async () => {
    expect(await service.get('jellyfin')).toEqual({
      enabled: false,
      url: '',
      pathMappings: [],
      hasKey: false
    })
    expect(await service.list()).toEqual({
      jellyfin: { enabled: false, url: '', pathMappings: [], hasKey: false },
      bazarr: { enabled: false, url: '', pathMappings: [], hasKey: false },
      sonarr: { enabled: false, url: '', pathMappings: [], hasKey: false },
      radarr: { enabled: false, url: '', pathMappings: [], hasKey: false }
    })
  })

  it('persists config per integration and keeps API keys write-only in SecretVault', async () => {
    const secret = 'jf_super_secret_token_987654'
    const saved = await service.set({
      id: 'jellyfin',
      enabled: true,
      url: 'https://jellyfin.local:8096/',
      pathMappings: [{ from: '/media/anime', to: '/mnt/anime' }],
      apiKey: secret
    })

    expect(saved).toEqual({
      enabled: true,
      url: 'https://jellyfin.local:8096',
      pathMappings: [{ from: '/media/anime', to: '/mnt/anime' }],
      hasKey: true
    })
    expect(JSON.stringify(saved)).not.toContain(secret)
    expect(onSecret).toHaveBeenCalledWith(secret)

    const fetched = await service.get('jellyfin')
    expect(fetched).toEqual(saved)
    expect(JSON.stringify(fetched)).not.toContain(secret)

    const all = await service.list()
    expect(all.jellyfin).toEqual(saved)
    expect(all.sonarr.hasKey).toBe(false)
    expect(all.radarr.hasKey).toBe(false)
    expect(JSON.stringify(all)).not.toContain(secret)

    // Key is stored encrypted in the vault and readable only by Main/server code.
    expect(await service.getApiKey('jellyfin')).toBe(secret)
    const secretRows = await t.client.execute('SELECT * FROM secrets')
    expect(JSON.stringify(secretRows.rows)).not.toContain(secret)
  })

  it('preserves existing key and unpatched fields on subsequent updates', async () => {
    await service.set({
      id: 'sonarr',
      enabled: true,
      url: 'http://localhost:8989/',
      pathMappings: [{ from: '/tv', to: '/data/tv' }],
      apiKey: 'sonarr-key-1'
    })

    const toggled = await service.set({ id: 'sonarr', enabled: false })
    expect(toggled).toEqual({
      enabled: false,
      url: 'http://localhost:8989',
      pathMappings: [{ from: '/tv', to: '/data/tv' }],
      hasKey: true
    })
    expect(await service.getApiKey('sonarr')).toBe('sonarr-key-1')
  })

  it('deletes the API key via clearKey or apiKey: null and flips hasKey back to false', async () => {
    await service.set({ id: 'jellyfin', apiKey: 'jf-key-1' })
    expect((await service.get('jellyfin')).hasKey).toBe(true)

    const afterClear = await service.clearKey('jellyfin')
    expect(afterClear.hasKey).toBe(false)
    expect((await service.get('jellyfin')).hasKey).toBe(false)
    expect(await service.getApiKey('jellyfin')).toBeNull()

    await service.set({ id: 'radarr', apiKey: 'radarr-key-1' })
    expect((await service.get('radarr')).hasKey).toBe(true)

    const afterNull = await service.set({ id: 'radarr', apiKey: null })
    expect(afterNull.hasKey).toBe(false)
    expect(await service.getApiKey('radarr')).toBeNull()
  })

  it.each([
    'ftp://files.local',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://user:pass@localhost:8096',
    'https://admin@jellyfin.local'
  ])('rejects %s with INVALID_INPUT without altering stored config or key', async (badUrl) => {
    await service.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://localhost:8096',
      apiKey: 'keep-me'
    })

    let caught: unknown
    try {
      await service.set({
        id: 'jellyfin',
        enabled: false,
        url: badUrl,
        apiKey: 'new-should-not-save'
      })
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(AppError)
    expect((caught as AppError).code).toBe('INVALID_INPUT')
    expect(await service.get('jellyfin')).toEqual({
      enabled: true,
      url: 'http://localhost:8096',
      pathMappings: [],
      hasKey: true
    })
    expect(await service.getApiKey('jellyfin')).toBe('keep-me')
  })

  it('rejects unknown integration ids and invalid keys with INVALID_INPUT', async () => {
    await expect(service.get('plex' as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(service.clearKey('plex' as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(service.set({ id: 'jellyfin', apiKey: '' })).rejects.toMatchObject({
      code: 'INVALID_INPUT'
    })
  })

  it('validates and normalizes pathMappings on save without mutating prior config on rejection', async () => {
    const saved = await service.set({
      id: 'jellyfin',
      pathMappings: [{ from: 'D:/Anime/', to: '/media/anime/' }]
    })
    expect(saved.pathMappings).toEqual([{ from: 'D:\\Anime', to: '/media/anime' }])

    const invalidCases = [
      [{ from: 'relative/dir', to: '/media' }],
      [{ from: '/anime', to: 'relative/dir' }],
      [{ from: '/anime/../secret', to: '/media' }],
      [{ from: '/anime', to: 'D:\\Media\\..' }],
      [
        { from: '/anime', to: '/a' },
        { from: '/anime/', to: '/b' }
      ],
      [
        { from: 'D:\\Anime', to: '/a' },
        { from: 'd:/anime', to: '/b' }
      ]
    ]

    for (const pathMappings of invalidCases) {
      await expect(service.set({ id: 'jellyfin', pathMappings })).rejects.toMatchObject({
        code: 'INVALID_INPUT'
      })
    }

    expect((await service.get('jellyfin')).pathMappings).toEqual([
      { from: 'D:\\Anime', to: '/media/anime' }
    ])
  })

  it('persists Sonarr/Radarr default target language and tag rules only from favorite languages', async () => {
    await settings.set('translation.targetLangs', ['pt-BR', 'en'])

    const saved = await service.set({
      id: 'sonarr',
      enabled: true,
      url: 'http://localhost:8989',
      defaultTargetLang: 'pt-br',
      tagTargetLangsEnabled: true,
      tagTargetLangs: [{ tagId: 5, tagLabel: 'anime', targetLang: 'en' }]
    })

    expect(saved).toEqual({
      enabled: true,
      url: 'http://localhost:8989',
      pathMappings: [],
      defaultTargetLang: 'pt-BR',
      tagTargetLangsEnabled: true,
      tagTargetLangs: [{ tagId: 5, tagLabel: 'anime', targetLang: 'en' }],
      hasKey: false
    })

    // Rejects non-favorite target languages on defaultTargetLang and tagTargetLangs.
    await expect(service.set({ id: 'sonarr', defaultTargetLang: 'ja' })).rejects.toMatchObject({
      code: 'INVALID_INPUT'
    })
    await expect(
      service.set({
        id: 'radarr',
        tagTargetLangsEnabled: true,
        tagTargetLangs: [{ tagId: 1, tagLabel: 'kids', targetLang: 'es' }]
      })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })

    // Disabling tag override preserves saved tag rules; setting defaultTargetLang: null reverts to global.
    const updated = await service.set({
      id: 'sonarr',
      defaultTargetLang: null,
      tagTargetLangsEnabled: false
    })
    expect(updated).toEqual({
      enabled: true,
      url: 'http://localhost:8989',
      pathMappings: [],
      tagTargetLangs: [{ tagId: 5, tagLabel: 'anime', targetLang: 'en' }],
      hasKey: false
    })

    // Rejects language/tag updates on non-*arr integrations.
    await expect(service.set({ id: 'jellyfin', defaultTargetLang: 'pt-BR' })).rejects.toMatchObject(
      { code: 'INVALID_INPUT' }
    )
  })
})
