import { describe, expect, it, vi } from 'vitest'
import type { RadarrLibraryService, SonarrLibraryService } from '../integrations/arr-library'
import { RadarrError } from '../integrations/radarr-client'
import { SonarrError } from '../integrations/sonarr-client'
import { libraryOperations } from './library.operations'
import { OperationRegistry } from './registry'
import { runOperation } from './run-operation'

const log = { warn: vi.fn(), error: vi.fn() }
const ctx = { files: {} as never }

describe('libraryOperations', () => {
  it('exposes Sonarr and Radarr library operations with input validation and error code mapping', async () => {
    const sonarrLibrary = {
      listSeries: vi.fn().mockResolvedValue({
        targetLang: 'pt-BR',
        items: [],
        computing: false,
        pendingCount: 0
      }),
      getSeriesDetail: vi.fn().mockResolvedValue({
        series: {
          id: 12,
          title: 'Frieren',
          year: 2023,
          tmdbId: 209867,
          tvdbId: 424536,
          imdbId: null,
          path: '/tv/Frieren',
          audioLanguage: 'ja',
          status: 'continuing',
          overview: null,
          added: null,
          posterUrl: null,
          backdropUrl: null
        },
        targetLang: 'pt-BR',
        coverage: { covered: 0, total: 0, missingFiles: 0, warningsCount: 0 },
        episodes: []
      }),
      prioritize: vi.fn().mockResolvedValue({ queued: 2 })
    }

    const radarrLibrary = {
      listMovies: vi.fn().mockResolvedValue({
        targetLang: 'pt-BR',
        items: [],
        computing: false,
        pendingCount: 0
      }),
      getMovieDetail: vi.fn().mockResolvedValue({
        movie: {
          id: 77,
          title: 'Akira',
          year: 1988,
          tmdbId: 149,
          imdbId: null,
          hasFile: false,
          path: '/movies/Akira',
          filePath: null,
          audioLanguage: 'ja',
          overview: null,
          added: null,
          posterUrl: null,
          backdropUrl: null
        },
        targetLang: 'pt-BR',
        coverage: { state: 'no-file' }
      }),
      prioritize: vi.fn().mockResolvedValue({ queued: 1 })
    }

    const registry = new OperationRegistry(
      libraryOperations({
        sonarrLibrary: sonarrLibrary as unknown as SonarrLibraryService,
        radarrLibrary: radarrLibrary as unknown as RadarrLibraryService
      })
    )

    expect(
      await runOperation(registry.find('library:sonarr-series')!, undefined, ctx, log)
    ).toMatchObject({ ok: true, data: { targetLang: 'pt-BR', items: [] } })

    expect(
      await runOperation(registry.find('library:sonarr-series-detail')!, { seriesId: 12 }, ctx, log)
    ).toMatchObject({ ok: true, data: { series: { id: 12 } } })

    expect(
      await runOperation(
        registry.find('library:sonarr-prioritize')!,
        { seriesIds: [12, 13] },
        ctx,
        log
      )
    ).toEqual({ ok: true, data: { queued: 2 } })

    expect(
      await runOperation(registry.find('library:radarr-movies')!, undefined, ctx, log)
    ).toMatchObject({ ok: true, data: { targetLang: 'pt-BR', items: [] } })

    expect(
      await runOperation(registry.find('library:radarr-movie-detail')!, { movieId: 77 }, ctx, log)
    ).toMatchObject({ ok: true, data: { movie: { id: 77 } } })

    expect(
      await runOperation(registry.find('library:radarr-prioritize')!, { movieIds: [77] }, ctx, log)
    ).toEqual({ ok: true, data: { queued: 1 } })

    // Invalid inputs rejected cleanly
    expect(
      await runOperation(registry.find('library:sonarr-series-detail')!, { seriesId: -1 }, ctx, log)
    ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })

    expect(
      await runOperation(registry.find('library:radarr-movie-detail')!, { movieId: 0 }, ctx, log)
    ).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })

    // Maps SonarrError and RadarrError to AppErrorCode
    sonarrLibrary.listSeries.mockRejectedValueOnce(new SonarrError('UNREACHABLE', 'down'))
    expect(
      await runOperation(registry.find('library:sonarr-series')!, undefined, ctx, log)
    ).toMatchObject({ ok: false, error: { code: 'SONARR_UNREACHABLE' } })

    radarrLibrary.listMovies.mockRejectedValueOnce(
      new RadarrError('UNAUTHORIZED', 'bad key', { status: 401 })
    )
    expect(
      await runOperation(registry.find('library:radarr-movies')!, undefined, ctx, log)
    ).toMatchObject({ ok: false, error: { code: 'RADARR_AUTH' } })
  })
})
