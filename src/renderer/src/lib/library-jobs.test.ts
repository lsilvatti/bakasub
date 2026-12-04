import { describe, expect, it } from 'vitest'
import {
  matchActiveEpisodeJobs,
  matchActiveMovieDetailJob,
  matchActiveMovieJobs,
  matchActiveSeriesJobs
} from './library-jobs'

describe('matchActiveSeriesJobs', () => {
  it('matches active jobs inside mapped series folders and ignores terminal jobs', () => {
    const series = [
      { id: 1, path: '/media/anime/Frieren' },
      { id: 2, path: '/media/anime/Dungeon Meshi' },
      { id: 3, path: 'D:\\Shows\\Severance' },
      { id: 4, path: '\\\\nas\\tv\\Dark' }
    ]
    const jobs = [
      { source: '/media/anime/Frieren/Season 01/ep01.mkv', status: 'queued' as const },
      { source: '/media/anime/Frieren/Season 01/ep02.mkv', status: 'running' as const },
      { source: '/media/anime/Dungeon Meshi/ep01.mkv', status: 'awaiting-confirmation' as const },
      { source: 'd:/shows/severance/s01e01.mkv', status: 'running' as const },
      { source: '\\\\NAS\\tv\\Dark\\s01e01.mkv', status: 'completed' as const }
    ]

    const matched = matchActiveSeriesJobs(series, jobs)
    expect(matched.get(1)).toBe('running')
    expect(matched.get(2)).toBe('queued')
    expect(matched.get(3)).toBe('running')
    expect(matched.has(4)).toBe(false)
  })

  it('picks the deepest containing series folder when paths are nested', () => {
    const series = [
      { id: 10, path: '/media/tv' },
      { id: 11, path: '/media/tv/Subfolder/Show' }
    ]
    const jobs = [{ source: '/media/tv/Subfolder/Show/S01E01.mkv', status: 'running' as const }]

    const matched = matchActiveSeriesJobs(series, jobs)
    expect(matched.has(10)).toBe(false)
    expect(matched.get(11)).toBe('running')
  })
})

describe('matchActiveEpisodeJobs', () => {
  it('matches active jobs on video paths and external subtitle paths with status priority', () => {
    const episodes = [
      {
        id: 101,
        path: '/media/anime/Show/Season 01/Show.S01E01.mkv',
        subtitles: []
      },
      {
        id: 102,
        path: '/media/anime/Show/Season 01/Show.S01E02.mkv',
        subtitles: [
          {
            source: 'external' as const,
            language: 'en',
            forced: false,
            sdh: false,
            format: 'srt' as const,
            path: '/media/anime/Show/Season 01/Show.S01E02.en.srt'
          }
        ]
      },
      {
        id: 103,
        path: '/media/anime/Show/Season 01/Show.S01E03.mkv',
        subtitles: []
      }
    ]
    const jobs = [
      {
        id: 'j1',
        source: '/media/anime/Show/Season 01/Show.S01E01.mkv',
        status: 'queued' as const,
        progress: { step: null }
      },
      {
        id: 'j2',
        source: '/media/anime/Show/Season 01/Show.S01E01.mkv',
        status: 'running' as const,
        progress: {
          step: 'translate' as const,
          translation: { done: 16, total: 25, cached: 0 }
        }
      },
      {
        id: 'j3',
        source: '/media/anime/Show/Season 01/Show.S01E02.en.srt',
        status: 'awaiting-confirmation' as const,
        progress: { step: 'preflight' as const }
      },
      {
        id: 'j4',
        source: '/media/anime/Show/Season 01/Show.S01E03.mkv',
        status: 'completed' as const,
        progress: { step: null }
      }
    ]

    const matched = matchActiveEpisodeJobs(episodes, jobs)
    expect(matched.get(101)).toEqual({ id: 'j2', status: 'running', progressPct: 64 })
    expect(matched.get(102)).toEqual({
      id: 'j3',
      status: 'awaiting-confirmation',
      progressPct: null
    })
    expect(matched.has(103)).toBe(false)
  })
})

describe('matchActiveMovieJobs', () => {
  it('matches active jobs by filePath, movie folder, and flat multi-movie stem disambiguation', () => {
    const movies = [
      {
        id: 1,
        path: '/media/movies/Spirited Away (2001)',
        filePath: '/media/movies/Spirited Away (2001)/Spirited Away (2001).mkv'
      },
      {
        id: 2,
        path: '/media/movies/Your Name (2016)',
        filePath: '/media/movies/Your Name (2016)/Your Name (2016).mkv'
      },
      {
        id: 3,
        path: '/media/flat',
        filePath: '/media/flat/Movie A (2020).mkv'
      },
      {
        id: 4,
        path: '/media/flat',
        filePath: '/media/flat/Movie B (2021).mkv'
      },
      {
        id: 5,
        path: '/media/movies/Done Movie (2022)',
        filePath: '/media/movies/Done Movie (2022)/Done Movie (2022).mkv'
      }
    ]
    const jobs = [
      {
        source: '/media/movies/Spirited Away (2001)/Spirited Away (2001).en.srt',
        status: 'queued' as const
      },
      {
        source: '/media/movies/Spirited Away (2001)/Spirited Away (2001).mkv',
        status: 'running' as const
      },
      {
        source: '/media/movies/Your Name (2016)/Your Name (2016).ja.ass',
        status: 'awaiting-confirmation' as const
      },
      { source: '/media/flat/Movie B (2021).en.srt', status: 'running' as const },
      {
        source: '/media/movies/Done Movie (2022)/Done Movie (2022).mkv',
        status: 'completed' as const
      }
    ]

    const matched = matchActiveMovieJobs(movies, jobs)
    expect(matched.get(1)).toBe('running')
    expect(matched.get(2)).toBe('queued')
    expect(matched.has(3)).toBe(false)
    expect(matched.get(4)).toBe('running')
    expect(matched.has(5)).toBe(false)
  })
})

describe('matchActiveMovieDetailJob', () => {
  it('matches active jobs by video path, loose subtitle path, or movie stem with priority', () => {
    const movie = {
      path: '/media/movies/Orbital Drift (2024)',
      filePath: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.mkv'
    }
    const subtitles = [
      {
        source: 'external' as const,
        path: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.en.srt'
      }
    ]
    const jobs = [
      {
        id: 'j-queued',
        source: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.en.srt',
        status: 'queued' as const,
        progress: { step: null }
      },
      {
        id: 'j-running',
        source: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.mkv',
        status: 'running' as const,
        progress: {
          step: 'translate' as const,
          translation: { done: 16, total: 25, cached: 0 }
        }
      },
      {
        id: 'j-other',
        source: '/media/movies/Orbital Drift (2024)/Other.Movie.2024.mkv',
        status: 'running' as const,
        progress: { step: null }
      }
    ]

    expect(matchActiveMovieDetailJob(movie, subtitles, jobs)).toEqual({
      id: 'j-running',
      status: 'running',
      progressPct: 64
    })

    const flatMovie = {
      path: '/media/flat',
      filePath: '/media/flat/Movie A (2020).mkv'
    }
    expect(
      matchActiveMovieDetailJob(
        flatMovie,
        [],
        [
          {
            id: 'j-b',
            source: '/media/flat/Movie B (2021).en.srt',
            status: 'running' as const,
            progress: { step: null }
          }
        ]
      )
    ).toBeNull()

    expect(
      matchActiveMovieDetailJob(
        flatMovie,
        [],
        [
          {
            id: 'j-a',
            source: '/media/flat/Movie A (2020).ja.ass',
            status: 'awaiting-confirmation' as const,
            progress: { step: 'preflight' as const }
          }
        ]
      )
    ).toEqual({
      id: 'j-a',
      status: 'awaiting-confirmation',
      progressPct: null
    })
  })
})
