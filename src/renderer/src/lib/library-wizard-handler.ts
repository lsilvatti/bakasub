import { useEffect } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { LibrarySubtitle, MediaRef, SubtitleTrackInfo } from '@shared/ipc-contract'
import { sourceKindOf } from '@shared/file-types'
import { canonicalTag, toBcp47 } from '@shared/languages'
import type { AppRouter } from '@renderer/app/router'
import type { MediaChoice } from '@renderer/components/media/media-choice'
import { qk } from '@renderer/data/query-keys'
import { settingsQuery } from '@renderer/data/settings'
import { errorMessage } from '@renderer/i18n/error-message'
import { baseName } from '@renderer/lib/format'
import { unwrap } from '@renderer/lib/ipc'
import { setPageState } from '@renderer/lib/page-state'
import { matchesLibraryTargetLanguage } from '@renderer/pages/library/library-list'
import type { LibraryBatchSeed } from '@renderer/pages/translate/batch/batch-rows'
import {
  initialBatchWizard,
  type BatchWizardState
} from '@renderer/pages/translate/batch/batch-state'
import {
  initialWizard,
  stepsFor,
  type WizardState,
  type WizardStep
} from '@renderer/pages/translate/wizard-state'
import {
  setLibraryWizardEntryHandler,
  type LibraryWizardEntryHandler,
  type LibraryWizardEntryRequest,
  type LibraryWizardSeriesContext
} from './library-wizard-entry'

/** Normalizes ISO 639-2 / BCP-47 language codes to lowercase BCP-47 for track matching. */
export function normalizeTrackLanguage(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const mapped = toBcp47(trimmed.toLowerCase()) ?? canonicalTag(trimmed) ?? trimmed
  const lower = mapped.replaceAll('_', '-').toLowerCase()
  return /^(und|mul|zxx|mis)$/.test(lower) ? null : lower
}

/** Finds translatable tracks matching the clicked library subtitle tag. */
export function matchSubtitleTracks(
  tracks: readonly SubtitleTrackInfo[],
  subtitle: LibrarySubtitle
): SubtitleTrackInfo[] {
  const usable = tracks.filter((t) => t.format !== null && t.forced === subtitle.forced)
  const target = normalizeTrackLanguage(subtitle.language)
  if (!target) {
    return usable.filter((t) => normalizeTrackLanguage(t.language) === null)
  }
  return usable.filter((t) =>
    matchesLibraryTargetLanguage(normalizeTrackLanguage(t.language), target)
  )
}

async function resolveSeriesMediaRef(
  series: LibraryWizardSeriesContext,
  queryClient: QueryClient
): Promise<MediaRef | null> {
  if (series.tmdbId && series.tmdbId > 0) {
    return { provider: 'tmdb', id: series.tmdbId, kind: 'series' }
  }
  if (series.tvdbId && series.tvdbId > 0) {
    const tvdbId = series.tvdbId
    try {
      const found = await queryClient.fetchQuery({
        queryKey: qk.media.findByTvdb(tvdbId),
        queryFn: () => unwrap(window.api.media.findByTvdb(tvdbId)),
        staleTime: Infinity
      })
      if (found) return { provider: 'tmdb', id: found.id, kind: 'series' }
    } catch {
      return null
    }
  }
  return null
}

async function resolveTargetLangOverride(
  targetLang: string | null,
  queryClient: QueryClient
): Promise<string | null> {
  if (!targetLang) return null
  const settings = await queryClient.ensureQueryData(settingsQuery).catch(() => undefined)
  const defaultTargetLang = settings?.['translation.defaultTargetLang'] ?? null
  return targetLang !== defaultTargetLang ? targetLang : null
}

function openBatchWizard(opts: {
  paths: string[]
  seeds: Record<string, LibraryBatchSeed>
  targetLangOverride: string | null
}): void {
  setPageState('translate.mode', 'many')
  setPageState('translate.batch.id', null)
  setPageState<BatchWizardState>('translate.batch', {
    ...initialBatchWizard,
    step: 'tracks',
    furthest: 1,
    source: { type: 'files', paths: opts.paths },
    flavor: 'pipeline',
    options: {
      ...initialBatchWizard.options,
      ...(opts.targetLangOverride ? { targetLang: opts.targetLangOverride } : {})
    },
    librarySeeds: opts.seeds
  })
}

function openSingleWizard(opts: {
  filePath: string
  kind: 'video' | 'subtitle'
  step: WizardStep
  trackId?: number | null
  trackAuto?: boolean
  targetLangOverride: string | null
  media: MediaChoice
}): void {
  const steps = stepsFor(opts.kind)
  const stepIndex = steps.indexOf(opts.step)
  setPageState('translate.mode', 'single')
  setPageState('translate.single.job', null)
  setPageState('translate.single.confirm', false)
  setPageState<WizardState>('translate.single', {
    ...initialWizard,
    file: { path: opts.filePath, name: baseName(opts.filePath), kind: opts.kind },
    step: opts.step,
    trackId: opts.trackId ?? null,
    trackAuto: Boolean(opts.trackAuto),
    targetLang: opts.targetLangOverride,
    media: opts.media,
    furthest: stepIndex >= 0 ? stepIndex : 0,
    notice: null
  })
}

export function createLibraryWizardEntryHandler(deps: {
  queryClient: QueryClient
  router: Pick<AppRouter, 'navigate'>
}): LibraryWizardEntryHandler {
  let latestSeq = 0

  return async (req: LibraryWizardEntryRequest): Promise<void> => {
    const seq = ++latestSeq
    const isCurrent = (): boolean => seq === latestSeq

    switch (req.kind) {
      case 'series-batch': {
        if (req.episodes.length === 0) return
        const [ref, targetLangOverride] = await Promise.all([
          resolveSeriesMediaRef(req.series, deps.queryClient),
          resolveTargetLangOverride(req.series.targetLang, deps.queryClient)
        ])
        if (!isCurrent()) return
        const seeds: Record<string, LibraryBatchSeed> = {}
        const paths: string[] = []
        for (const ep of req.episodes) {
          paths.push(ep.path)
          seeds[ep.path] = {
            title: req.series.title,
            ref,
            season: ep.seasonNumber,
            episode: ep.episodeNumber,
            targetLang: req.series.targetLang,
            groupKey: `sonarr:${req.series.seriesId}`
          }
        }
        openBatchWizard({ paths, seeds, targetLangOverride })
        await deps.router.navigate({ to: '/translate' })
        return
      }

      case 'movie-file': {
        const ref: MediaRef | null =
          req.movie.tmdbId && req.movie.tmdbId > 0
            ? { provider: 'tmdb', id: req.movie.tmdbId, kind: 'movie' }
            : null
        const targetLangOverride = await resolveTargetLangOverride(
          req.movie.targetLang,
          deps.queryClient
        )
        if (!isCurrent()) return
        const seeds: Record<string, LibraryBatchSeed> = {
          [req.movie.filePath]: {
            title: req.movie.title,
            ref,
            season: null,
            episode: null,
            targetLang: req.movie.targetLang,
            groupKey: `radarr:${req.movie.movieId}`
          }
        }
        openBatchWizard({ paths: [req.movie.filePath], seeds, targetLangOverride })
        await deps.router.navigate({ to: '/translate' })
        return
      }

      case 'series-subtitle':
      case 'movie-subtitle': {
        const isSeries = req.kind === 'series-subtitle'
        const videoPath = isSeries ? req.episode.path : req.movie.filePath
        const contextTitle = isSeries ? req.series.title : req.movie.title
        const contextTargetLang = isSeries ? req.series.targetLang : req.movie.targetLang
        const season = isSeries ? req.episode.seasonNumber : null
        const episode = isSeries ? req.episode.episodeNumber : null
        const refPromise = isSeries
          ? resolveSeriesMediaRef(req.series, deps.queryClient)
          : Promise.resolve<MediaRef | null>(
              req.movie.tmdbId && req.movie.tmdbId > 0
                ? { provider: 'tmdb', id: req.movie.tmdbId, kind: 'movie' }
                : null
            )
        const targetLangPromise = resolveTargetLangOverride(contextTargetLang, deps.queryClient)

        if (req.subtitle.source === 'external') {
          const subPath = req.subtitle.path
          if (!subPath || sourceKindOf(subPath) !== 'subtitle') return
          const [ref, targetLangOverride] = await Promise.all([refPromise, targetLangPromise])
          if (!isCurrent()) return
          openSingleWizard({
            filePath: subPath,
            kind: 'subtitle',
            step: 'preset',
            targetLangOverride,
            media: {
              ref,
              auto: false,
              season,
              episode,
              include: true,
              seeded: true,
              fromLibrary: true,
              libraryTitle: contextTitle
            }
          })
          await deps.router.navigate({ to: '/translate' })
          return
        }

        const probePromise = deps.queryClient.fetchQuery({
          queryKey: qk.media.probe(videoPath),
          queryFn: () => unwrap(window.api.media.probe(videoPath)),
          staleTime: Infinity
        })

        let probe
        let ref: MediaRef | null
        let targetLangOverride: string | null
        try {
          ;[probe, ref, targetLangOverride] = await Promise.all([
            probePromise,
            refPromise,
            targetLangPromise
          ])
        } catch (err) {
          if (isCurrent()) toast.error(errorMessage(err))
          return
        }
        if (!isCurrent()) return

        const matching = matchSubtitleTracks(probe.subtitles, req.subtitle)
        const singleMatch = matching.length === 1
        openSingleWizard({
          filePath: videoPath,
          kind: 'video',
          step: singleMatch ? 'preset' : 'track',
          trackId: matching[0]?.id ?? null,
          trackAuto: singleMatch,
          targetLangOverride,
          media: {
            ref,
            auto: false,
            season,
            episode,
            include: true,
            seeded: true,
            fromLibrary: true,
            libraryTitle: contextTitle
          }
        })
        await deps.router.navigate({ to: '/translate' })
      }
    }
  }
}

/** Registers the library → translate wizard entry handler for the app lifetime. */
export function useLibraryWizardEntry(
  queryClient: QueryClient,
  router: Pick<AppRouter, 'navigate'>,
  enabled = true
): void {
  useEffect(() => {
    if (!enabled) return
    return setLibraryWizardEntryHandler(createLibraryWizardEntryHandler({ queryClient, router }))
  }, [queryClient, router, enabled])
}
