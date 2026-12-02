import { TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { DecimalInput } from '@renderer/components/ui/decimal-input'
import { HelpTip } from '@renderer/components/ui/help-tip'
import { formatDecimal, parseDecimal } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'

/** Label + description on the left, the control on the right; stacks on narrow windows. */
export function SettingRow({
  label,
  description,
  htmlFor,
  help,
  align = 'center',
  children
}: {
  label: ReactNode
  description?: ReactNode
  htmlFor?: string
  help?: ReactNode
  /** `start` for tall controls (a list), so the label stays next to its first item. */
  align?: 'center' | 'start'
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'grid gap-2 py-3 sm:grid-cols-[1fr_auto] sm:gap-6',
        align === 'start' ? 'sm:items-start' : 'sm:items-center'
      )}
    >
      <div className="grid gap-0.5">
        <span className="flex items-center gap-1.5">
          <label htmlFor={htmlFor} className="text-sm font-medium">
            {label}
          </label>
          {help ? <HelpTip>{help}</HelpTip> : null}
        </span>
        {description ? (
          <p className="max-w-[60ch] text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="sm:justify-self-end">{children}</div>
    </div>
  )
}

/** Faixa recomendada dentro dos limites aceitos, com o aviso de cada lado. */
export interface Recommended {
  readonly min: number
  readonly max: number
  /** Consequência de ficar abaixo / acima. */
  readonly low: string
  readonly high: string
}

/**
 * Integer (or decimal) field that saves on blur/Enter, only when valid. `nullable` adds an
 * empty state ("no limit"): clearing the field saves `null`. `recommended` draws the accepted
 * range with the recommended band and warns (without blocking) when the value leaves it.
 */
export function NumberSetting({
  label,
  description,
  value,
  min,
  max,
  step = 1,
  unit,
  nullable = false,
  emptyLabel,
  inputClassName = 'w-28',
  help,
  recommended,
  onSave
}: {
  label: ReactNode
  description?: ReactNode
  value: number | null | undefined
  min: number
  max: number
  step?: number
  unit?: string
  nullable?: boolean
  emptyLabel?: string
  /** Width of the field (wider when the placeholder is a phrase). */
  inputClassName?: string
  help?: ReactNode
  recommended?: Recommended
  onSave: (v: number | null) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const shown =
    draft ??
    (value === null || value === undefined
      ? ''
      : formatDecimal(value, i18n.language, { grouping: false }))
  const parsed = shown.trim() === '' ? null : parseDecimal(shown)
  const invalid =
    (parsed === null && !nullable) ||
    (parsed !== null &&
      (Number.isNaN(parsed) ||
        parsed < min ||
        parsed > max ||
        // Whole numbers take no separator: "1.000" must not be read as 1.
        (step >= 1 && /[.,]/.test(shown))))

  const current = invalid ? value : parsed
  const warning =
    recommended && typeof current === 'number'
      ? current < recommended.min
        ? recommended.low
        : current > recommended.max
          ? recommended.high
          : null
      : null

  const commit = (): void => {
    // Invalid: keep the text and the message, so the user sees what to fix.
    if (draft === null || invalid) return
    if (parsed !== value) onSave(parsed)
    setDraft(null)
  }

  return (
    <SettingRow
      label={label}
      htmlFor={id}
      help={help}
      description={
        <>
          {description}
          {recommended ? (
            <span className="block">
              {t('settings.advanced.recommended', { min: recommended.min, max: recommended.max })}
            </span>
          ) : null}
          {invalid ? (
            <span className="block text-destructive">{t('settings.range', { min, max })}</span>
          ) : warning ? (
            <span role="status" className="mt-0.5 flex items-start gap-1 text-warning">
              <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
              {warning}
            </span>
          ) : null}
        </>
      }
    >
      <span className="grid justify-items-end gap-1.5">
        <span className="flex items-center gap-2">
          <DecimalInput
            id={id}
            min={min}
            max={max}
            step={step}
            value={shown}
            placeholder={emptyLabel}
            aria-invalid={invalid || undefined}
            onValueChange={setDraft}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
            className={cn(inputClassName, 'text-right tabular-nums')}
          />
          {unit ? <span className="text-xs text-muted-foreground">{unit}</span> : null}
        </span>
      </span>
    </SettingRow>
  )
}
