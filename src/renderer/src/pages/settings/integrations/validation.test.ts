import { describe, expect, it } from 'vitest'
import { clientMappingPrefixKey, normalizeClientUrl, validateMappingRows } from './validation'

describe('normalizeClientUrl', () => {
  it('allows empty string and normalizes trailing slashes on http/https', () => {
    expect(normalizeClientUrl('')).toEqual({ ok: true, normalized: '' })
    expect(normalizeClientUrl('   ')).toEqual({ ok: true, normalized: '' })
    expect(normalizeClientUrl('http://localhost:8096/')).toEqual({
      ok: true,
      normalized: 'http://localhost:8096'
    })
    expect(normalizeClientUrl('https://jf.example.com/jellyfin///')).toEqual({
      ok: true,
      normalized: 'https://jf.example.com/jellyfin'
    })
  })

  it('rejects unsupported schemes, credentials, queries and fragments', () => {
    expect(normalizeClientUrl('ftp://localhost:8096')).toEqual({ ok: false })
    expect(normalizeClientUrl('http://user:pass@localhost:8096')).toEqual({ ok: false })
    expect(normalizeClientUrl('http://localhost:8096?x=1')).toEqual({ ok: false })
    expect(normalizeClientUrl('http://localhost:8096#frag')).toEqual({ ok: false })
    expect(normalizeClientUrl('not-a-url')).toEqual({ ok: false })
  })
})

describe('validateMappingRows', () => {
  it('skips completely empty draft rows and accepts valid POSIX and Windows pairs', () => {
    const res = validateMappingRows([
      { from: '', to: '' },
      { from: 'D:\\Animes\\', to: '/data/anime/' },
      { from: '/media/movies', to: '/data/movies' }
    ])
    expect(res.valid).toBe(true)
    expect(res.rowErrors).toEqual([null, null, null])
    expect(res.savable).toEqual([
      { from: 'D:\\Animes\\', to: '/data/anime/' },
      { from: '/media/movies', to: '/data/movies' }
    ])
  })

  it('flags incomplete rows, relative paths, traversal and duplicate from prefixes', () => {
    expect(clientMappingPrefixKey('D:\\Anime\\')).toBe(clientMappingPrefixKey('d:/anime'))

    const res = validateMappingRows([
      { from: '/media/anime', to: '' },
      { from: 'relative/path', to: '/data/a' },
      { from: '/media/b', to: '../escape' },
      { from: '/media/shows', to: '/data/shows' },
      { from: '/media/shows/', to: '/data/other' }
    ])
    expect(res.valid).toBe(false)
    expect(res.rowErrors).toEqual(['incomplete', 'invalidFrom', 'invalidTo', null, 'duplicateFrom'])
  })
})
