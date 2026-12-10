import { useTranslation } from 'react-i18next'
import type { BatchPlan, LooseSubtitleInfo, SubtitleTrackInfo } from '@shared/ipc-contract'
import { languageName } from '@renderer/lib/languages'
import type { BatchRow, RowEdit, RowProblem } from './batch-rows'
import type { BatchFlavor, BatchOptions } from './batch-state'
import type { Grouping, PresetSuggestions, Work } from './works'

/** What every step of the batch wizard reads and changes. */
export interface BatchCtx {
  plan: BatchPlan
  flavor: BatchFlavor
  rows: BatchRow[]
  grouping: Grouping
  /** Every included file is one recognized title: no Titles step, one form for the preset. */
  single: Work | null
  /** The user changed the automatic grouping. */
  regrouped: boolean
  problems: (RowProblem | null)[]
  /** Some file was identified without a TMDB key: the Titles step offers to add one. */
  noTmdbKey: boolean
  /** Preset suggested by each work's TMDB details (see `suggestPreset`). */
  suggestions: PresetSuggestions
  options: BatchOptions
  edit: (edits: Record<string, RowEdit>) => void
  setGrouping: (g: Grouping | null) => void
  setOptions: (patch: Partial<BatchOptions>) => void
}

export const editRow = (ctx: BatchCtx, i: number, e: RowEdit): void =>
  ctx.edit({ [ctx.rows[i].item.path]: e })

/** "Loose subtitle · English · SRT · forced": a subtitle file next to the video, without its name. */
export function useLooseText(): (l: LooseSubtitleInfo) => string {
  const { t, i18n } = useTranslation()
  return (l) =>
    [
      t('batch.tracks.loose'),
      l.language ? languageName(l.language, i18n.language) : t('batch.tracks.noLanguage'),
      l.format.toUpperCase(),
      l.forced ? t('batch.tracks.forced') : null,
      l.sdh ? t('batch.tracks.sdh') : null
    ]
      .filter(Boolean)
      .join(' · ')
}

/** "English · ASS · Full Subtitles · 380 lines". */
export function useTrackText(): (t: SubtitleTrackInfo, withLines?: boolean) => string {
  const { t, i18n } = useTranslation()
  return (tr, withLines = true) =>
    [
      tr.language ? languageName(tr.language, i18n.language) : t('batch.tracks.noLanguage'),
      tr.format?.toUpperCase() ?? t('batch.tracks.image'),
      tr.name,
      withLines && tr.eventCount ? t('translate.track.events', { count: tr.eventCount }) : null
    ]
      .filter(Boolean)
      .join(' · ')
}
