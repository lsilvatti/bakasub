import { describe, expect, it } from 'vitest'
import { resolveRadarrMovieIds, resolveSonarrSeriesIds } from './arr-rescan'

describe('resolveSonarrSeriesIds', () => {
  it('deduplicates multiple episodes and outputs inside the same series folder', () => {
    const ids = resolveSonarrSeriesIds(
      [
        '/media/tv/Frieren/Season 01/Frieren - S01E01.pt-BR.srt',
        '/media/tv/Frieren/Season 01/Frieren - S01E02.pt-BR.srt',
        '/media/tv/Frieren/Season 02/Frieren - S02E01.mkv',
        '/media/tv/Frieren 2/Season 01/ep01.srt',
        '/media/tv/Frieren'
      ],
      [{ id: 42, path: '/tv/Frieren'.replace('/tv', '/media/tv') }]
    )

    expect(ids).toEqual([42])
  })

  it('prefers the deepest matching folder when series paths are nested', () => {
    const ids = resolveSonarrSeriesIds(
      ['/media/tv/Collection/Spin-off/S01E01.pt-BR.srt'],
      [
        { id: 1, path: '/media/tv/Collection' },
        { id: 2, path: '/media/tv/Collection/Spin-off' }
      ]
    )

    expect(ids).toEqual([2])
  })

  it('matches Windows drive and UNC paths case-insensitively', () => {
    const ids = resolveSonarrSeriesIds(
      [
        'd:\\media\\tv\\spy x family\\Season 01\\ep01.pt-BR.srt',
        '\\\\NAS\\Media\\Anime\\Bocchi\\ep01.ass'
      ],
      [
        { id: 7, path: 'D:\\Media\\TV\\Spy x Family' },
        { id: 8, path: '\\\\nas\\media\\Anime\\Bocchi' }
      ]
    )

    expect(ids).toEqual([7, 8])
  })
})

describe('resolveRadarrMovieIds', () => {
  it('matches outputs inside the mapped movie folder and ignores sibling prefixes', () => {
    const ids = resolveRadarrMovieIds(
      [
        '/media/movies/Akira (1988)/Akira (1988).pt-BR.srt',
        '/media/movies/Akira (1988)/Akira (1988).mkv',
        '/media/movies/Akira (1988) Part 2/other.srt',
        '/downloads/standalone.srt'
      ],
      [
        {
          id: 77,
          path: '/media/movies/Akira (1988)',
          filePath: '/media/movies/Akira (1988)/Akira (1988).mkv'
        },
        {
          id: 99,
          path: '/media/movies/Upcoming (2026)',
          filePath: null
        }
      ]
    )

    expect(ids).toEqual([77])
  })

  it('matches a movie folder even when filePath is null if it is the sole movie in that folder', () => {
    const ids = resolveRadarrMovieIds(
      ['/media/movies/Upcoming (2026)/Upcoming (2026).pt-BR.srt'],
      [{ id: 99, path: '/media/movies/Upcoming (2026)', filePath: null }]
    )

    expect(ids).toEqual([99])
  })

  it('disambiguates multiple movies in the same flat folder by filePath stem', () => {
    const movies = [
      { id: 1, path: '/media/movies', filePath: '/media/movies/FilmA.mkv' },
      { id: 2, path: '/media/movies', filePath: '/media/movies/FilmB.mkv' }
    ]

    expect(resolveRadarrMovieIds(['/media/movies/FilmB.pt-BR.srt'], movies)).toEqual([2])
    expect(resolveRadarrMovieIds(['/media/movies/FilmB.mkv'], movies)).toEqual([2])
    expect(resolveRadarrMovieIds(['/media/movies/Unrelated.pt-BR.srt'], movies)).toEqual([])
  })

  it('matches Windows UNC movie folders case-insensitively', () => {
    const ids = resolveRadarrMovieIds(
      ['\\\\NAS\\Media\\Movies\\Spirited Away (2001)\\Spirited.Away.pt-BR.ass'],
      [
        {
          id: 88,
          path: '\\\\nas\\media\\Movies\\Spirited Away (2001)',
          filePath: '\\\\nas\\media\\Movies\\Spirited Away (2001)\\Spirited.Away.mkv'
        }
      ]
    )

    expect(ids).toEqual([88])
  })
})
