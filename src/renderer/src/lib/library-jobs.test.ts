import { describe, expect, it } from 'vitest'
import { matchActiveSeriesJobs } from './library-jobs'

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
