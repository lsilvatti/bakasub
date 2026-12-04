import { describe, expect, it } from 'vitest'
import type { PathMapping } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { mapPath, mappingPrefixKey, normalizeMappingPath } from './path-mapping'

interface MapCase {
  name: string
  path: string
  mappings: PathMapping[]
  expected: string
}

const MAP_CASES: MapCase[] = [
  // Vazio / sem casamento
  {
    name: 'empty mappings keeps POSIX path unchanged',
    path: '/anime/Show/ep01.mkv',
    mappings: [],
    expected: '/anime/Show/ep01.mkv'
  },
  {
    name: 'empty mappings keeps Windows path unchanged',
    path: 'D:\\Anime\\Show\\ep01.mkv',
    mappings: [],
    expected: 'D:\\Anime\\Show\\ep01.mkv'
  },
  {
    name: 'empty input path returns empty string',
    path: '',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: ''
  },
  {
    name: 'no matching prefix keeps path unchanged (including trailing slash)',
    path: '/movies/Film/film.mkv/',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: '/movies/Film/film.mkv/'
  },
  {
    name: 'different Windows drive letter does not match',
    path: 'C:\\Anime\\ep01.mkv',
    mappings: [{ from: 'D:\\Anime', to: '/media/anime' }],
    expected: 'C:\\Anime\\ep01.mkv'
  },

  // Prefixo mais longo vence
  {
    name: 'longest prefix wins when shorter prefix appears first',
    path: '/anime/ovas/specials/ep01.mkv',
    mappings: [
      { from: '/anime', to: '/media/anime' },
      { from: '/anime/ovas', to: '/media/ovas' },
      { from: '/anime/ovas/specials', to: '/media/specials' }
    ],
    expected: '/media/specials/ep01.mkv'
  },
  {
    name: 'longest prefix wins when longer prefix appears first',
    path: '/anime/ovas/ep01.mkv',
    mappings: [
      { from: '/anime/ovas', to: '/media/ovas' },
      { from: '/anime', to: '/media/anime' }
    ],
    expected: '/media/ovas/ep01.mkv'
  },
  {
    name: 'deeper prefix beats root / mapping',
    path: '/anime/Show/ep01.mkv',
    mappings: [
      { from: '/', to: '/host' },
      { from: '/anime', to: '/media/anime' }
    ],
    expected: '/media/anime/Show/ep01.mkv'
  },
  {
    name: 'root / mapping catches unmatched POSIX path',
    path: '/other/ep01.mkv',
    mappings: [
      { from: '/', to: '/host' },
      { from: '/anime', to: '/media/anime' }
    ],
    expected: '/host/other/ep01.mkv'
  },

  // Fronteira de segmento
  {
    name: 'respects segment boundary: /anime does not match /animes/x',
    path: '/animes/Show/ep01.mkv',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: '/animes/Show/ep01.mkv'
  },
  {
    name: 'respects segment boundary: /anime does not match /anime-hd/x',
    path: '/anime-hd/Show/ep01.mkv',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: '/anime-hd/Show/ep01.mkv'
  },
  {
    name: 'exact prefix match maps to target root',
    path: '/anime',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: '/media/anime'
  },
  {
    name: 'respects UNC share boundary: \\\\nas\\media does not match \\\\nas\\media2',
    path: '\\\\nas\\media2\\ep01.mkv',
    mappings: [{ from: '\\\\nas\\media', to: '/mnt/media' }],
    expected: '\\\\nas\\media2\\ep01.mkv'
  },

  // Barra final e separadores repetidos
  {
    name: 'handles trailing slashes on from, to, and input path',
    path: '/anime/',
    mappings: [{ from: '/anime/', to: '/media/anime/' }],
    expected: '/media/anime'
  },
  {
    name: 'normalizes trailing and duplicate slashes on POSIX mapping',
    path: '/anime//Show/ep01.mkv',
    mappings: [{ from: '/anime///', to: '/media/anime//' }],
    expected: '/media/anime/Show/ep01.mkv'
  },
  {
    name: 'maps POSIX prefix into root / without double slash',
    path: '/anime/ep01.mkv',
    mappings: [{ from: '/anime', to: '/' }],
    expected: '/ep01.mkv'
  },
  {
    name: 'exact match into root / returns /',
    path: '/anime',
    mappings: [{ from: '/anime', to: '/' }],
    expected: '/'
  },

  // Windows -> POSIX
  {
    name: 'Windows -> POSIX basic drive mapping',
    path: 'D:\\Anime\\Show\\ep01.mkv',
    mappings: [{ from: 'D:\\Anime', to: '/media/anime' }],
    expected: '/media/anime/Show/ep01.mkv'
  },
  {
    name: 'Windows -> POSIX is case-insensitive on prefix and preserves remainder casing',
    path: 'd:\\ANIME\\Frieren\\Ep01.mkv',
    mappings: [{ from: 'D:\\Anime\\', to: '/media/anime/' }],
    expected: '/media/anime/Frieren/Ep01.mkv'
  },
  {
    name: 'Windows -> POSIX normalizes forward slashes in Windows from/path',
    path: 'D:/Anime/Show/ep01.mkv',
    mappings: [{ from: 'D:\\Anime', to: '/media/anime' }],
    expected: '/media/anime/Show/ep01.mkv'
  },
  {
    name: 'Windows -> POSIX drive root D:\\ mapping',
    path: 'D:\\Show\\ep01.mkv',
    mappings: [{ from: 'D:\\', to: '/mnt/d' }],
    expected: '/mnt/d/Show/ep01.mkv'
  },
  {
    name: 'Windows UNC -> POSIX case-insensitive mapping',
    path: '\\\\NAS\\Media\\Anime\\Ep01.mkv',
    mappings: [{ from: '\\\\nas\\media\\anime\\', to: '/media/anime' }],
    expected: '/media/anime/Ep01.mkv'
  },

  // POSIX -> Windows
  {
    name: 'POSIX -> Windows basic mapping uses backslashes',
    path: '/tv/Frieren/Season 01/ep01.mkv',
    mappings: [{ from: '/tv', to: 'D:\\Anime' }],
    expected: 'D:\\Anime\\Frieren\\Season 01\\ep01.mkv'
  },
  {
    name: 'POSIX -> Windows is case-sensitive on POSIX from prefix',
    path: '/TV/Frieren/ep01.mkv',
    mappings: [{ from: '/tv', to: 'D:\\Anime' }],
    expected: '/TV/Frieren/ep01.mkv'
  },
  {
    name: 'POSIX -> Windows normalizes forward slashes in target Windows path',
    path: '/tv/Frieren/ep01.mkv',
    mappings: [{ from: '/tv/', to: 'D:/Anime/' }],
    expected: 'D:\\Anime\\Frieren\\ep01.mkv'
  },
  {
    name: 'POSIX -> Windows drive root D:\\ without double backslash',
    path: '/tv/Frieren/ep01.mkv',
    mappings: [{ from: '/tv', to: 'D:\\' }],
    expected: 'D:\\Frieren\\ep01.mkv'
  },
  {
    name: 'POSIX -> Windows exact match into drive root D:\\',
    path: '/tv',
    mappings: [{ from: '/tv', to: 'D:\\' }],
    expected: 'D:\\'
  },
  {
    name: 'POSIX -> Windows UNC target',
    path: '/tv/Frieren/ep01.mkv',
    mappings: [{ from: '/tv', to: '\\\\nas\\media\\' }],
    expected: '\\\\nas\\media\\Frieren\\ep01.mkv'
  },

  // Windows -> Windows
  {
    name: 'Windows -> Windows case-insensitive prefix',
    path: 'd:\\anime\\Show\\Ep01.mkv',
    mappings: [{ from: 'D:\\Anime', to: 'E:\\Media\\Anime' }],
    expected: 'E:\\Media\\Anime\\Show\\Ep01.mkv'
  },

  // Segurança: .. recusado
  {
    name: 'input path containing .. traversal segment is not translated',
    path: '/anime/../etc/passwd',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: '/anime/../etc/passwd'
  },
  {
    name: 'mapping containing .. traversal is ignored when calling mapPath directly',
    path: '/anime/ep01.mkv',
    mappings: [{ from: '/anime/../anime', to: '/media/anime' }],
    expected: '/anime/ep01.mkv'
  },
  {
    name: 'filename containing double dots (not .. segment) still translates',
    path: '/anime/Show..2/ep..01.mkv',
    mappings: [{ from: '/anime', to: '/media/anime' }],
    expected: '/media/anime/Show..2/ep..01.mkv'
  }
]

describe('mapPath', () => {
  it.each(MAP_CASES)('$name', ({ path, mappings, expected }) => {
    expect(mapPath(path, mappings)).toBe(expected)
  })
})

describe('normalizeMappingPath', () => {
  it.each([
    [' /media/anime/ ', '/media/anime'],
    ['///media//anime///', '/media/anime'],
    ['/', '/'],
    ['///', '/'],
    ['D:\\Anime\\', 'D:\\Anime'],
    ['D:/Anime/Sub/', 'D:\\Anime\\Sub'],
    ['D:\\', 'D:\\'],
    ['d:/', 'd:\\'],
    ['\\\\NAS\\Media\\', '\\\\NAS\\Media'],
    ['\\\\NAS\\Media\\Anime/', '\\\\NAS\\Media\\Anime'],
    ['/anime/Show..2', '/anime/Show..2'],
    ['/anime/./Show', '/anime/Show']
  ])('normalizes %j to %j', (input, expected) => {
    expect(normalizeMappingPath(input)).toBe(expected)
  })

  it.each([
    '',
    '   ',
    'anime/show',
    './anime',
    '../anime',
    'D:anime',
    'C:',
    '\\anime',
    '\\\\',
    '\\\\server',
    '\\\\server\\',
    '/anime/../etc',
    '/..',
    'D:\\Anime\\..\\Other',
    'D:\\..',
    '\\\\nas\\..\\share',
    '\\\\nas\\share\\..\\x',
    '/a\0b',
    '/a\nb',
    `/${'a'.repeat(4100)}`
  ])('rejects invalid mapping path %j with AppError(INVALID_INPUT)', (input) => {
    let thrown: unknown
    try {
      normalizeMappingPath(input)
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(AppError)
    expect((thrown as AppError).code).toBe('INVALID_INPUT')
  })
})

describe('mappingPrefixKey', () => {
  it('folds case and separators for Windows paths while keeping POSIX case-sensitive', () => {
    expect(mappingPrefixKey('D:\\Anime\\')).toBe(mappingPrefixKey('d:/anime'))
    expect(mappingPrefixKey('\\\\NAS\\Media\\Anime/')).toBe(
      mappingPrefixKey('\\\\nas\\media\\anime')
    )
    expect(mappingPrefixKey('/anime/')).toBe(mappingPrefixKey('/anime'))
    expect(mappingPrefixKey('/Anime')).not.toBe(mappingPrefixKey('/anime'))
  })
})
