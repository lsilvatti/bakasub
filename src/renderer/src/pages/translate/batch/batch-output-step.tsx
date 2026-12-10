import { useTranslation } from 'react-i18next'
import { useOutputPrefs } from '@renderer/data/output-prefs'
import { useSettings } from '@renderer/data/settings'
import { outputFolder, translateOutputNames } from '@renderer/lib/output-names'
import { episodeCode } from '@renderer/lib/episode'
import { isMp4 } from '@shared/file-types'
import { cn } from '@renderer/lib/utils'
import { OutputStep } from '../output-step'
import type { BatchCtx } from './batch-ctx'
import { Issues, KindBadge } from './batch-parts'
import { sourceFormat } from './batch-rows'
import { defaultSettings, usesLooseSubtitle } from './batch-state'
import { effectiveSettings, rowsOf, workPreset } from './works'
import { useSettingsLabels } from './use-settings-labels'

/** What to save and the mux options (shared by the batch), then a review. */
export function BatchOutputStep({ ctx }: { ctx: BatchCtx }): React.JSX.Element {
  const { t } = useTranslation()
  const label = useSettingsLabels()
  const o = ctx.options
  const prefs = useOutputPrefs()
  const defaultLang = useSettings().data?.['translation.defaultTargetLang'] ?? null
  const video = ctx.flavor === 'pipeline'
  const mode = o.outputMode ?? prefs.mode
  // Preview of the first included file: the rest follow the same rule.
  const first = ctx.rows.find((r) => r.include)
  const lang = o.targetLang ?? defaultLang
  const preview =
    first && lang
      ? {
          names: translateOutputNames(
            first.item.path,
            lang,
            video
              ? ((first && sourceFormat(first)) ?? 'srt')
              : (first.item.path.split('.').pop() ?? 'srt'),
            video ? mode : 'subtitle'
          ),
          folder: outputFolder(first.item.path),
          example: true
        }
      : null
  // Without the "More options" block the name preview ends on its own divider.
  // Like the single-file wizard: the option exists when the source is a loose subtitle.
  const loose = usesLooseSubtitle(ctx.flavor, ctx.rows)
  const closedAbove = !!preview && !(video && mode !== 'subtitle')
  return (
    <>
      <OutputStep
        video={video}
        inPlace={ctx.rows.some((r) => r.include && !isMp4(r.item.path))}
        mode={mode}
        mux={o.mux}
        includeOriginal={loose ? !!o.includeOriginal : undefined}
        preview={preview}
        onMode={(outputMode) => ctx.setOptions({ outputMode })}
        onMux={(patch) => ctx.setOptions({ mux: { ...o.mux, ...patch } })}
        onIncludeOriginal={(includeOriginal) => ctx.setOptions({ includeOriginal })}
      />
      <section
        aria-labelledby="batch-review"
        className={cn('grid grid-cols-[minmax(0,1fr)] gap-2', !closedAbove && 'border-t pt-4')}
      >
        <h3 id="batch-review" className="text-sm font-semibold">
          {t('batch.output.review')}
        </h3>
        <Issues ctx={ctx} />
        <ul className="grid grid-cols-[minmax(0,1fr)] divide-y">
          {ctx.grouping.works.map((w) => {
            const idx = rowsOf(ctx.grouping, ctx.rows, w.id).filter((i) => ctx.rows[i].include)
            if (!idx.length) return null
            const s = effectiveSettings(w, defaultSettings(o))
            const eps = idx.flatMap((i) => {
              const r = ctx.rows[i]
              return w.ref?.kind === 'series' && r.season !== null && r.episode !== null
                ? [episodeCode(r.season, r.episode)]
                : []
            })
            return (
              <li key={w.id} className="grid grid-cols-[minmax(0,1fr)] gap-0.5 py-2 text-sm">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {w.name}
                  <KindBadge work={w} />
                </span>
                <span className="text-xs text-muted-foreground">
                  {[
                    t('batch.works.files', { count: idx.length }),
                    eps.length ? `${eps[0]}–${eps[eps.length - 1]}` : null,
                    label.preset(workPreset(w, ctx.suggestions)),
                    label.model(s.model),
                    label.lang(s.targetLang)
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            )
          })}
        </ul>
      </section>
    </>
  )
}
