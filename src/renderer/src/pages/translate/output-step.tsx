import { useTranslation } from 'react-i18next'
import type { OutputMode } from '@shared/ipc-contract'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { OutputFolder } from '@renderer/components/files/output-folder'
import { MoreOptions } from '@renderer/components/output/more-options'
import { NamePreview, OverwriteOption, RadioChoice } from '@renderer/components/output/output-parts'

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
 * Where and how the file is saved: for videos what to write (video, subtitle only or both), what
 * will be saved, and the folder. The mux options, "include the original" and "replace files" wait
 * under "More options" with a line that sums up their values. Hidden for subtitle files.
 */
export function OutputStep({
  video,
  outputDir,
  mode,
  mux,
  overwrite,
  includeOriginal,
  preview,
  onFolder,
  onMode,
  onMux,
  onOverwrite,
  onIncludeOriginal
}: {
  video: boolean
  outputDir: string | null
  mode: OutputMode
  mux: MuxChoice
  overwrite: boolean
  includeOriginal?: boolean
  preview?: OutputPreview | null
  onFolder: (dir: string | null) => void
  onMode: (mode: OutputMode) => void
  onMux: (patch: Partial<MuxChoice>) => void
  onOverwrite: (v: boolean) => void
  onIncludeOriginal?: (v: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const writesVideo = video && mode !== 'subtitle'
  const options: { key: keyof MuxChoice; label: string }[] = [
    { key: 'setDefault', label: t('translate.output.setDefault') },
    { key: 'keepOriginalSubtitles', label: t('translate.output.keepOriginal') }
  ]
  const summary = [
    ...(writesVideo
      ? [
          mux.setDefault ? t('translate.output.sum.setDefault') : null,
          mux.keepOriginalSubtitles ? t('translate.output.sum.keepOriginal') : null,
          includeOriginal ? t('translate.output.sum.includeOriginal') : null
        ]
      : []),
    overwrite ? t('translate.output.sum.overwrite') : null
  ].filter(Boolean)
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
        <NamePreview {...preview} className="border-b-0">
          <OutputFolder hidePath value={outputDir} onChange={onFolder} />
        </NamePreview>
      ) : (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">{t('translate.output.folder')}</span>
          <OutputFolder value={outputDir} onChange={onFolder} />
        </div>
      )}
      <MoreOptions summary={summary.length ? summary.join(' · ') : t('translate.output.sum.none')}>
        {writesVideo ? (
          <div className="grid gap-2">
            {options.map((o) => (
              <label key={o.key} className="flex items-center gap-2.5 text-sm">
                <Checkbox
                  checked={mux[o.key]}
                  onCheckedChange={(v) => onMux({ [o.key]: v === true })}
                />
                {o.label}
              </label>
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
        ) : null}
        <OverwriteOption value={overwrite} onChange={onOverwrite} />
      </MoreOptions>
    </div>
  )
}
