import { describe, expect, it } from 'vitest'
import { readServerConfig, type ServerConfig } from './config'

const read = (env: NodeJS.ProcessEnv, root?: string): ServerConfig =>
  readServerConfig(env, { appRoot: '/app', cwd: '/work', root })

describe('readServerConfig', () => {
  it('uses the container layout: /data, /config and the mounted volumes', () => {
    const c = read({})
    expect(c.paths).toEqual({
      root: '/data',
      database: '/data/bakasub.db',
      cache: '/data/cache',
      logs: '/data/logs',
      logFile: '/data/logs/main.log',
      bin: '/data/bin',
      config: '/config',
      migrations: '/app/drizzle'
    })
    expect(c).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
      trustProxy: [],
      allowedHosts: [],
      mediaDirs: null
    })
    expect(c.logLevel).toBe('info')
    expect(c.webDir).toBe('/app/out/renderer')
  })

  it('puts the whole layout under --root, resolved against the cwd', () => {
    const c = read({}, 'local')
    expect(c.paths.root).toBe('/work/local/data')
    expect(c.paths.database).toBe('/work/local/data/bakasub.db')
    expect(c.paths.config).toBe('/work/local/config')
    expect(c.mediaDirs).toEqual(['/work/local/media', '/work/local/output'])
  })

  it('reads every override; relative paths resolve against the cwd', () => {
    const c = read({
      BAKASUB_MIGRATIONS_DIR: '/opt/drizzle',
      BAKASUB_HOST: '0.0.0.0',
      BAKASUB_PORT: '9000',
      BAKASUB_TRUST_PROXY: ' 172.18.0.0/16 , 10.0.0.1,fd00::/8 ',
      BAKASUB_ALLOWED_HOSTS: ' BakaSub.Example.com ,media.example.org.',
      BAKASUB_LOG_LEVEL: 'debug',
      BAKASUB_WEB_DIR: 'ui'
    })
    expect(c.paths.migrations).toBe('/opt/drizzle')
    expect(c).toMatchObject({
      host: '0.0.0.0',
      port: 9000,
      trustProxy: ['172.18.0.0/16', '10.0.0.1', 'fd00::/8'],
      allowedHosts: ['bakasub.example.com', 'media.example.org'],
      webDir: '/work/ui'
    })
    expect(c.logLevel).toBe('debug')
  })

  it('ignores the variables it no longer reads', () => {
    const c = read({
      BAKASUB_DATA_DIR: '/elsewhere',
      BAKASUB_MEDIA_DIRS: '/mnt/anime',
      BAKASUB_ADMIN_TOKEN: 'x'
    })
    expect(c.paths.root).toBe('/data')
    expect(c.mediaDirs).toBeNull()
  })

  it('stops the boot on a value it does not understand', () => {
    expect(() => read({ BAKASUB_PORT: '70000' })).toThrow(/BAKASUB_PORT/)
    expect(() => read({ BAKASUB_PORT: 'http' })).toThrow(/BAKASUB_PORT/)
    expect(() => read({ BAKASUB_LOG_LEVEL: 'trace' })).toThrow(/BAKASUB_LOG_LEVEL/)
    for (const bad of ['proxy', '10.0.0.0/33', 'fd00::/129', '10.0.0.0/8/1', '10.0.0.0/x'])
      expect(() => read({ BAKASUB_TRUST_PROXY: bad })).toThrow(/BAKASUB_TRUST_PROXY/)
    for (const bad of ['https://bakasub.example.com', 'bakasub.example.com:443', '*.example.com'])
      expect(() => read({ BAKASUB_ALLOWED_HOSTS: bad })).toThrow(/BAKASUB_ALLOWED_HOSTS/)
  })
})
