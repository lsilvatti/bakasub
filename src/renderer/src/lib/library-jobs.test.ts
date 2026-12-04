import { describe, expect, it } from 'vitest'
import { matchActiveEpisodeJobs, matchActiveSeriesJobs } from './library-jobs'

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
