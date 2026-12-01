import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { SubtitleCleanupOptions } from '@shared/ipc-contract'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { NO_CLEANUP, type CleanupSupport } from '@renderer/lib/cleanup'
import { cn } from '@renderer/lib/utils'

/**
 * "Subtitle cleanup": what to remove before translating. With only ASS/SSA input the group is
 * disabled, shows everything off and says why; the remembered choice is not touched.
 */
export function CleanupOptions({
  value,
  support,
  onChange
}: {
  value: SubtitleCleanupOptions
  support: CleanupSupport
  onChange: (v: SubtitleCleanupOptions) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const intro = useId()
  const disabled = support === 'none'
  const shown = disabled ? { ...NO_CLEANUP, keepLyrics: false } : value
  const option = (
    key: keyof SubtitleCleanupOptions
  ): Pick<OptionProps, 'label' | 'checked' | 'disabled' | 'onChange'> => ({
    label: t(`cleanup.${key}`),
    checked: shown[key],
    disabled,
    onChange: (checked) => onChange({ ...value, [key]: checked })
  })
  return (
    <div className="border-t pt-4">
      <fieldset className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-describedby={intro}>
        <legend className="mb-1 text-sm font-medium">{t('cleanup.title')}</legend>
        <p id={intro} className="text-xs text-muted-foreground">
          {disabled ? t('cleanup.unsupported') : t('cleanup.intro')}
        </p>
        {support === 'partial' ? (
          <p className="text-xs text-warning">{t('cleanup.mixed')}</p>
        ) : null}
        <Option {...option('hearingImpaired')} hint={t('cleanup.hearingImpairedHint')} />
        <Option
          {...option('keepLyrics')}
          disabled={disabled || !value.hearingImpaired}
          className="pl-6.5"
        />
        <Option {...option('removeTags')} hint={t('cleanup.removeTagsHint')} />
        <Option {...option('removeEmoji')} />
      </fieldset>
    </div>
  )
}

interface OptionProps {
  label: string
  hint?: string
  checked: boolean
  disabled: boolean
  className?: string
  onChange: (checked: boolean) => void
}

function Option({
  label,
  hint,
  checked,
  disabled,
  className,
  onChange
}: OptionProps): React.JSX.Element {
  const id = useId()
  return (
    <div className={cn('grid gap-1', className)}>
      <label
        className={cn('flex items-center gap-2.5 text-sm', disabled && 'text-muted-foreground')}
      >
        <Checkbox
          checked={checked}
          disabled={disabled}
          aria-describedby={hint ? id : undefined}
          onCheckedChange={(v) => onChange(v === true)}
        />
        {label}
      </label>
      {hint ? (
        <p id={id} className="pl-6.5 text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
