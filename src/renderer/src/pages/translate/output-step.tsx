import { useTranslation } from 'react-i18next'
import type { OutputMode } from '@shared/ipc-contract'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { MoreOptions } from '@renderer/components/output/more-options'
import {
  DropOriginalNote,
  NamePreview,
  RadioChoice
} from '@renderer/components/output/output-parts'

export interface MuxChoice {
  setDefault: boolean
  keepOriginalSubtitles: boolean
}

export interface OutputPreview {
  names: string[]
  folder: string
  /** A batch previews its first file only. */
  example?: boolean
}

/**
 * What is saved: for videos the video, the subtitle only or both, always next to the source and
 * replacing what is there. The mux options and "include the original" wait under "More options"
 * with a line that sums up their values.
 */
export function OutputStep({
  video,
  inPlace = true,
  mode,
  mux,
  includeOriginal,
  preview,
  onMode,
  onMux,
  onIncludeOriginal
}: {
  video: boolean
  /** The video written replaces the source (an MKV); `false` for an MP4, which stays. */
  inPlace?: boolean
  mode: OutputMode
  mux: MuxChoice
  includeOriginal?: boolean
  preview?: OutputPreview | null
  onMode: (mode: OutputMode) => void
  onMux: (patch: Partial<MuxChoice>) => void
  onIncludeOriginal?: (v: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const writesVideo = video && mode !== 'subtitle'
  const options: { key: keyof MuxChoice; label: string }[] = [
    { key: 'setDefault', label: t('translate.output.setDefault') },
    { key: 'keepOriginalSubtitles', label: t('translate.output.keepOriginal') }
  ]
  const dropsOriginal = writesVideo && inPlace && !mux.keepOriginalSubtitles
  const summary = writesVideo
    ? [
        mux.setDefault ? t('translate.output.sum.setDefault') : null,
        mux.keepOriginalSubtitles
          ? t('translate.output.sum.keepOriginal')
          : dropsOriginal
            ? t('translate.output.sum.dropOriginal')
            : null,
        includeOriginal ? t('translate.output.sum.includeOriginal') : null
      ].filter(Boolean)
    : []
  return (
    <div className="grid gap-4">
      {video ? (
        <RadioChoice
          legend={t('translate.output.mode.label')}
          name="output-mode"
          value={mode}
          onChange={onMode}
          options={(['mux', 'subtitle', 'both'] as const).map((m) => ({
            value: m,
            label: t(`translate.output.mode.${m}`),
            hint: t(`translate.output.mode.${m}Hint`)
          }))}
        />
      ) : null}
      {preview ? (
        // The "More options" divider right below closes the preview: no bottom border of its own.
        <NamePreview {...preview} className={writesVideo ? 'border-b-0' : undefined} />
      ) : null}
      {writesVideo ? (
        <MoreOptions
          summary={summary.length ? summary.join(' · ') : t('translate.output.sum.none')}
        >
          <div className="grid gap-2">
            {options.map((o) => (
              <div key={o.key} className="grid gap-1">
                <label className="flex items-center gap-2.5 text-sm">
                  <Checkbox
                    checked={mux[o.key]}
                    onCheckedChange={(v) => onMux({ [o.key]: v === true })}
                  />
                  {o.label}
                </label>
                {o.key === 'keepOriginalSubtitles' && dropsOriginal ? <DropOriginalNote /> : null}
              </div>
            ))}
            {includeOriginal !== undefined ? (
              <label className="flex items-center gap-2.5 text-sm">
                <Checkbox
                  checked={includeOriginal}
                  onCheckedChange={(v) => onIncludeOriginal?.(v === true)}
                />
                {t('translate.output.includeOriginal')}
              </label>
            ) : null}
          </div>
        </MoreOptions>
      ) : null}
    </div>
  )
}
