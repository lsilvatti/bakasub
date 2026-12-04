import type { LibrarySubtitle } from '@shared/ipc-contract'

export interface LibraryWizardSeriesContext {
  kind: 'series'
  seriesId: number
  title: string
  year: number
  tmdbId: number | null
  tvdbId: number | null
  imdbId: string | null
  targetLang: string | null
}

export interface LibraryWizardEpisodeRef {
  episodeId: number
  episodeFileId: number
  seasonNumber: number
  episodeNumber: number
  title: string
  path: string
}

export interface LibraryWizardMovieContext {
  kind: 'movie'
  movieId: number
  title: string
  year: number
  tmdbId: number | null
  imdbId: string | null
  targetLang: string | null
  path: string
  filePath: string
}

/**
 * Entry-point requests emitted by Library detail screens and implemented by #215
 * ("Entrada no wizard"). Embedded subtitle clicks may return a Promise while probing the file;
 * the UI keeps the clicked tag in its probing state until the Promise settles.
 */
export type LibraryWizardEntryRequest =
  | {
      kind: 'series-batch'
      trigger: 'selection' | 'episode'
      series: LibraryWizardSeriesContext
      episodes: LibraryWizardEpisodeRef[]
    }
  | {
      kind: 'series-subtitle'
      series: LibraryWizardSeriesContext
      episode: LibraryWizardEpisodeRef
      subtitle: LibrarySubtitle
    }
  | {
      kind: 'movie-file'
      movie: LibraryWizardMovieContext
    }
  | {
      kind: 'movie-subtitle'
      movie: LibraryWizardMovieContext
      subtitle: LibrarySubtitle
    }

export type LibraryWizardEntryHandler = (request: LibraryWizardEntryRequest) => void | Promise<void>

const defaultHandler: LibraryWizardEntryHandler = () => {
  // Implemented by ticket #215 (Library wizard entry).
}

let registeredHandler: LibraryWizardEntryHandler = defaultHandler

export function setLibraryWizardEntryHandler(handler: LibraryWizardEntryHandler): () => void {
  registeredHandler = handler
  return () => {
    if (registeredHandler === handler) registeredHandler = defaultHandler
  }
}

export function dispatchLibraryWizardEntry(
  request: LibraryWizardEntryRequest
): void | Promise<void> {
  return registeredHandler(request)
}
