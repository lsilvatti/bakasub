import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@renderer/components/ui/checkbox'

/** In the download confirmation: adds ffmpeg (optional, only MP4 extraction needs it). Off by default. */
export function FfmpegOption({
  checked,
  onChange,
  disabled
}: {
  checked: boolean
  onChange(checked: boolean): void
  disabled?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const hint = useId()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <label className="flex items-center gap-2.5 text-sm">
        <Checkbox
          checked={checked}
          disabled={disabled}
          aria-describedby={hint}
          onCheckedChange={(v) => onChange(v === true)}
        />
        {t('welcome.tools.ffmpeg.option')}
      </label>
      <p id={hint} className="pl-6.5 text-xs text-muted-foreground">
        {t('welcome.tools.ffmpeg.hint')}
      </p>
    </div>
  )
}
