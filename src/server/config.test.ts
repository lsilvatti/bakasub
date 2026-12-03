import { describe, expect, it } from 'vitest'
import { readServerConfig, type ServerConfig } from './config'

const TOKEN = 'old-access-token'

const read = (env: NodeJS.ProcessEnv): ServerConfig =>
  readServerConfig(env, { appRoot: '/app', cwd: '/work' })

describe('readServerConfig', () => {
  it('defaults to /data, port 8080 and no sidecar download', () => {
    const c = read({})
    expect(c.paths).toEqual({
      root: '/data',
      database: '/data/bakasub.db',
      cache: '/data/cache',
      logs: '/data/logs',
      logFile: '/data/logs/main.log',
      bin: '/data/bin',
      migrations: '/app/drizzle'
    })
    expect(c).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
      configDir: null,
      legacyAdminToken: null,
      trustProxy: [],
      allowSidecarDownload: false
    })
    expect(c.logLevel).toBe('info')
    expect(c.mediaDirs).toEqual(['/media', '/output'])
    expect(c.webDir).toBe('/app/out/renderer')
  })

  it('reads the media folders and refuses the filesystem root', () => {
    const c = read({
      BAKASUB_MEDIA_DIRS: ' /mnt/anime , library,/mnt/anime ',
      BAKASUB_WEB_DIR: 'ui'
    })
    expect(c.mediaDirs).toEqual(['/mnt/anime', '/work/library'])
    expect(c.webDir).toBe('/work/ui')
    expect(() => read({ BAKASUB_MEDIA_DIRS: '/media,/' })).toThrow(/BAKASUB_MEDIA_DIRS/)
    expect(() => read({ BAKASUB_MEDIA_DIRS: ' , ' })).toThrow(/BAKASUB_MEDIA_DIRS/)
  })

  it('reads every override; relative paths resolve against the cwd', () => {
    const c = read({
      BAKASUB_DATA_DIR: 'state',
      BAKASUB_MIGRATIONS_DIR: '/opt/drizzle',
      BAKASUB_HOST: '0.0.0.0',
      BAKASUB_PORT: '9000',
      BAKASUB_ADMIN_TOKEN: TOKEN,
      BAKASUB_CONFIG_DIR: 'conf',
      BAKASUB_TRUST_PROXY: ' 172.18.0.0/16 , 10.0.0.1,fd00::/8 ',
      BAKASUB_ALLOW_SIDECAR_DOWNLOAD: 'TRUE',
      BAKASUB_LOG_LEVEL: 'debug'
    })
    expect(c.paths.root).toBe('/work/state')
    expect(c.paths.database).toBe('/work/state/bakasub.db')
    expect(c.paths.migrations).toBe('/opt/drizzle')
    expect(c).toMatchObject({
      host: '0.0.0.0',
      port: 9000,
      configDir: '/work/conf',
      legacyAdminToken: TOKEN,
      trustProxy: ['172.18.0.0/16', '10.0.0.1', 'fd00::/8'],
      allowSidecarDownload: true
    })
    expect(c.logLevel).toBe('debug')
  })

  it('stops the boot on a value it does not understand', () => {
    expect(() => read({ BAKASUB_ALLOW_SIDECAR_DOWNLOAD: 'sim' })).toThrow(
      /BAKASUB_ALLOW_SIDECAR_DOWNLOAD/
    )
    expect(() => read({ BAKASUB_PORT: '70000' })).toThrow(/BAKASUB_PORT/)
    expect(() => read({ BAKASUB_PORT: 'http' })).toThrow(/BAKASUB_PORT/)
    expect(() => read({ BAKASUB_LOG_LEVEL: 'trace' })).toThrow(/BAKASUB_LOG_LEVEL/)
    for (const bad of ['proxy', '10.0.0.0/33', 'fd00::/129', '10.0.0.0/8/1', '10.0.0.0/x'])
      expect(() => read({ BAKASUB_TRUST_PROXY: bad })).toThrow(/BAKASUB_TRUST_PROXY/)
  })

  it('keeps BAKASUB_ADMIN_TOKEN of previous versions only to confirm setup', () => {
    expect(read({ BAKASUB_ADMIN_TOKEN: ` ${TOKEN} ` }).legacyAdminToken).toBe(TOKEN)
    expect(read({ BAKASUB_ADMIN_TOKEN: '  ' }).legacyAdminToken).toBeNull()
  })
})
