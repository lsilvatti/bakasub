import { z } from 'zod'
import { AppError } from '../errors'
import type { RadarrLibraryService, SonarrLibraryService } from '../integrations/arr-library'
import { radarrAppErrorCode, RadarrError } from '../integrations/radarr-client'
import { sonarrAppErrorCode, SonarrError } from '../integrations/sonarr-client'
import { defineOperation, type AnyOperation } from './operation'

const listInputSchema = z
  .object({
    targetLang: z.string().trim().min(1).max(35).optional(),
    visibleIds: z.array(z.number().int().positive()).max(500).optional(),
    refresh: z.boolean().optional()
  })
  .strict()
  .optional()

const seriesDetailInputSchema = z
  .object({
    seriesId: z.number().int().positive(),
    targetLang: z.string().trim().min(1).max(35).optional(),
    refresh: z.boolean().optional()
  })
  .strict()

const movieDetailInputSchema = z
  .object({
    movieId: z.number().int().positive(),
    targetLang: z.string().trim().min(1).max(35).optional(),
    refresh: z.boolean().optional()
  })
  .strict()

const prioritizeSeriesInputSchema = z
  .object({
    seriesIds: z.array(z.number().int().positive()).max(500)
  })
  .strict()

const prioritizeMoviesInputSchema = z
  .object({
    movieIds: z.array(z.number().int().positive()).max(500)
  })
  .strict()

async function withSonarrErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof SonarrError) {
      throw new AppError(sonarrAppErrorCode(err), err.message)
    }
    throw err
  }
}

async function withRadarrErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof RadarrError) {
      throw new AppError(radarrAppErrorCode(err), err.message)
    }
    throw err
  }
}

export function libraryOperations(deps: {
  sonarrLibrary: Pick<SonarrLibraryService, 'listSeries' | 'getSeriesDetail' | 'prioritize'>
  radarrLibrary: Pick<RadarrLibraryService, 'listMovies' | 'getMovieDetail' | 'prioritize'>
}): AnyOperation[] {
  return [
    defineOperation('library:sonarr-series', {
      input: listInputSchema,
      handle: (input) => withSonarrErrors(() => deps.sonarrLibrary.listSeries(input ?? undefined))
    }),
    defineOperation('library:sonarr-series-detail', {
      input: seriesDetailInputSchema,
      handle: (input) => withSonarrErrors(() => deps.sonarrLibrary.getSeriesDetail(input))
    }),
    defineOperation('library:sonarr-prioritize', {
      input: prioritizeSeriesInputSchema,
      handle: ({ seriesIds }) => withSonarrErrors(() => deps.sonarrLibrary.prioritize(seriesIds))
    }),
    defineOperation('library:radarr-movies', {
      input: listInputSchema,
      handle: (input) => withRadarrErrors(() => deps.radarrLibrary.listMovies(input ?? undefined))
    }),
    defineOperation('library:radarr-movie-detail', {
      input: movieDetailInputSchema,
      handle: (input) => withRadarrErrors(() => deps.radarrLibrary.getMovieDetail(input))
    }),
    defineOperation('library:radarr-prioritize', {
      input: prioritizeMoviesInputSchema,
      handle: ({ movieIds }) => withRadarrErrors(() => deps.radarrLibrary.prioritize(movieIds))
    })
  ]
}
