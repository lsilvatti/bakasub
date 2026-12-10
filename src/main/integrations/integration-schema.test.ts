import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { AppError } from '../errors'
import { SettingsService } from '../settings/settings.service'
import {
  DEFAULT_INTEGRATION_CONFIG,
  integrationConfigSchema,
  integrationSetInputSchema,
  normalizeIntegrationUrl
} from './integration-schema'

describe('normalizeIntegrationUrl', () => {
  it.each([
    ['', ''],
    ['   ', ''],
    ['http://localhost:8096', 'http://localhost:8096'],
    ['http://localhost:8096/', 'http://localhost:8096'],
    ['http://localhost:8096///', 'http://localhost:8096'],
    ['  https://jellyfin.example.com/  ', 'https://jellyfin.example.com'],
    ['https://example.com/sonarr/', 'https://example.com/sonarr'],
    ['https://example.com/radarr///', 'https://example.com/radarr'],
    ['http://[::1]:8096/', 'http://[::1]:8096']
  ])('normalizes %j to %j', (input, expected) => {
    expect(normalizeIntegrationUrl(input)).toBe(expected)
  })

  it.each([
    'ftp://files.example.com',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,test',
    'http://user:pass@localhost:8096',
    'https://user@localhost:8096',
    'https://:pass@localhost:8096',
    'http://:@localhost:8096',
    'http://localhost:8096?token=abc',
    'http://localhost:8096#section',
    'http://localhost:8096/\npath',
    'http://localhost:8096/\x00',
    'not a url',
    `https://example.com/${'a'.repeat(2050)}`
  ])('rejects invalid URL %j with AppError(INVALID_INPUT)', (input) => {
    let thrown: unknown
    try {
      normalizeIntegrationUrl(input)
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(AppError)
    expect((thrown as AppError).code).toBe('INVALID_INPUT')
  })
})

describe('integrationConfigSchema', () => {
  it('validates and normalizes a valid config', () => {
    const parsed = integrationConfigSchema.parse({
      enabled: true,
      url: 'https://media.lan/jellyfin/',
      pathMappings: [
        { from: ' /media/ ', to: ' /data/media/ ' },
        { from: 'D:/Anime/', to: '/mnt/anime/' }
      ]
    })
    expect(parsed).toEqual({
      enabled: true,
      url: 'https://media.lan/jellyfin',
      pathMappings: [
        { from: '/media', to: '/data/media' },
        { from: 'D:\\Anime', to: '/mnt/anime' }
      ]
    })
  })

  it('rejects empty, relative, .. traversal, duplicate from, null bytes and unknown keys', () => {
    const invalidConfigs = [
      { enabled: true, url: 'http://localhost:8096', pathMappings: [{ from: '   ', to: '/data' }] },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media', to: '   ' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: 'relative/path', to: '/data' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media', to: 'D:relative' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media/../etc', to: '/data' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media', to: 'D:\\Anime\\..\\Secret' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [
          { from: '/anime', to: '/a' },
          { from: '/anime/', to: '/b' }
        ]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [
          { from: 'D:\\Anime', to: '/a' },
          { from: 'd:/anime/', to: '/b' }
        ]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/a\0b', to: '/data' }]
      },
      {
        ...DEFAULT_INTEGRATION_CONFIG,
        extra: 1
      }
    ]

    for (const candidate of invalidConfigs) {
      expect(integrationConfigSchema.safeParse(candidate).success).toBe(false)
    }
  })

  it('allows distinct POSIX cases and duplicate target "to" prefixes', () => {
    expect(
      integrationConfigSchema.safeParse({
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [
          { from: '/Anime', to: '/media' },
          { from: '/anime', to: '/media' }
        ]
      }).success
    ).toBe(true)
  })

  it('validates and normalizes wildcard path mappings and rejects invalid wildcard usage', () => {
    const valid = integrationConfigSchema.parse({
      enabled: true,
      url: 'http://localhost:8096',
      pathMappings: [
        { from: ' /mnt/*/animes/ ', to: ' /data/animes/ ' },
        { from: 'D:/Series/*/', to: '/media/*' },
        { from: '\\\\nas\\media\\*\\', to: '/mnt/nas/*' }
      ]
    })
    expect(valid.pathMappings).toEqual([
      { from: '/mnt/*/animes', to: '/data/animes' },
      { from: 'D:\\Series\\*', to: '/media/*' },
      { from: '\\\\nas\\media\\*', to: '/mnt/nas/*' }
    ])

    const invalidWildcards = [
      // More * in `to` than `from`
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media', to: '/data/*' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media/*', to: '/data/*/*' }]
      },
      // Double wildcard **
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media/**', to: '/data' }]
      },
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '/media/*', to: '/data/**' }]
      },
      // Wildcard in UNC root
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [{ from: '\\\\nas\\*\\tv', to: '/tv' }]
      },
      // Duplicate wildcard `from` (Windows case-insensitive)
      {
        enabled: true,
        url: 'http://localhost:8096',
        pathMappings: [
          { from: 'D:\\Series\\*', to: '/a' },
          { from: 'd:/series/*/', to: '/b' }
        ]
      }
    ]

    for (const candidate of invalidWildcards) {
      expect(integrationConfigSchema.safeParse(candidate).success).toBe(false)
    }
  })

  it('rejects empty apiKey in integrationSetInputSchema while allowing null and omitted', () => {
    expect(integrationSetInputSchema.safeParse({ id: 'jellyfin' }).success).toBe(true)
    expect(integrationSetInputSchema.safeParse({ id: 'jellyfin', apiKey: null }).success).toBe(true)
    expect(integrationSetInputSchema.safeParse({ id: 'jellyfin', apiKey: 'abc123' }).success).toBe(
      true
    )
    expect(integrationSetInputSchema.safeParse({ id: 'jellyfin', apiKey: '' }).success).toBe(false)
    expect(integrationSetInputSchema.safeParse({ id: 'jellyfin', apiKey: 'a b' }).success).toBe(
      false
    )
    expect(integrationSetInputSchema.safeParse({ id: 'jellyfin', apiKey: 'ab"cd' }).success).toBe(
      false
    )
  })

  it('validates Sonarr/Radarr target language and tag rules while rejecting them for Jellyfin/Bazarr', () => {
    const valid = integrationConfigSchema.parse({
      enabled: true,
      url: 'http://localhost:8989',
      pathMappings: [],
      defaultTargetLang: 'pt-br',
      tagTargetLangsEnabled: true,
      tagTargetLangs: [{ tagId: 3, tagLabel: '  anime  ', targetLang: 'en-us' }]
    })
    expect(valid).toEqual({
      enabled: true,
      url: 'http://localhost:8989',
      pathMappings: [],
      defaultTargetLang: 'pt-BR',
      tagTargetLangsEnabled: true,
      tagTargetLangs: [{ tagId: 3, tagLabel: 'anime', targetLang: 'en-US' }]
    })

    // Empty / default language fields normalize cleanly without adding optional keys.
    expect(
      integrationConfigSchema.parse({
        enabled: false,
        url: '',
        pathMappings: [],
        defaultTargetLang: null,
        tagTargetLangsEnabled: false,
        tagTargetLangs: []
      })
    ).toEqual(DEFAULT_INTEGRATION_CONFIG)

    // Rejects duplicate tag IDs and invalid BCP-47 tags.
    expect(
      integrationSetInputSchema.safeParse({
        id: 'sonarr',
        tagTargetLangs: [
          { tagId: 1, targetLang: 'pt-BR' },
          { tagId: 1, targetLang: 'en' }
        ]
      }).success
    ).toBe(false)
    expect(
      integrationSetInputSchema.safeParse({
        id: 'radarr',
        defaultTargetLang: 'und'
      }).success
    ).toBe(false)

    // Rejects language/tag fields on Jellyfin and Bazarr.
    expect(
      integrationSetInputSchema.safeParse({
        id: 'jellyfin',
        defaultTargetLang: 'pt-BR'
      }).success
    ).toBe(false)
    expect(
      integrationSetInputSchema.safeParse({
        id: 'bazarr',
        tagTargetLangsEnabled: true
      }).success
    ).toBe(false)
  })
})

describe('SETTINGS_SCHEMA integrations.*', () => {
  let t: Awaited<ReturnType<typeof openTestDatabase>>
  let settings: SettingsService

  beforeEach(async () => {
    t = await openTestDatabase()
    settings = new SettingsService(new SettingsRepository(t.db))
  })
  afterEach(() => t.close())

  it('returns disabled defaults with empty url and pathMappings for all integrations', async () => {
    for (const key of [
      'integrations.jellyfin',
      'integrations.bazarr',
      'integrations.sonarr',
      'integrations.radarr'
    ] as const) {
      expect(await settings.get(key)).toEqual({
        enabled: false,
        url: '',
        pathMappings: []
      })
    }
  })

  it('persists normalized config and falls back to default on corrupt JSON', async () => {
    await settings.set('integrations.sonarr', {
      enabled: true,
      url: 'http://sonarr.local:8989/',
      pathMappings: [{ from: '/tv', to: '/media/tv' }]
    })
    expect(await settings.get('integrations.sonarr')).toEqual({
      enabled: true,
      url: 'http://sonarr.local:8989',
      pathMappings: [{ from: '/tv', to: '/media/tv' }]
    })

    await t.client.execute(
      `INSERT OR REPLACE INTO settings (key, value) VALUES ('integrations.radarr', '{"enabled":true,"url":"ftp://bad","pathMappings":[]}')`
    )
    expect(await settings.get('integrations.radarr')).toEqual(DEFAULT_INTEGRATION_CONFIG)
  })
})
