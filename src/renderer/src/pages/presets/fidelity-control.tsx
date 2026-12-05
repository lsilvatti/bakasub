import { useTranslation } from 'react-i18next'
import { FIDELITY_POINTS, nearestFidelity } from '@renderer/lib/fidelity'
import { formatDecimal, parseDecimal } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'

/**
 * Faithful · Balanced · Free. The point nearest to the saved temperature is marked; clicking one
 * writes its value into the draft, so an untouched preset keeps its exact number.
 */
export function FidelityControl({
  id,
  value,
  onChange,
  ...aria
}: {
  id?: string
  /** The draft text, as typed in the app language. */
  value: string
  onChange: (temperature: string) => void
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const parsed = parseDecimal(value)
  const current = Number.isNaN(parsed) ? null : nearestFidelity(parsed)
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={t('presets.field.temperature')}
      className="grid w-full grid-cols-3 overflow-hidden rounded-md border sm:inline-flex sm:w-fit"
      {...aria}
    >
      {FIDELITY_POINTS.map((point) => (
        <button
          key={point.key}
          type="button"
          role="radio"
          aria-checked={current === point.key}
          onClick={() => onChange(formatDecimal(point.temperature, i18n.language))}
          className={cn(
            'px-2 py-1.5 text-center text-sm not-first:border-l sm:px-3.5',
            current === point.key
              ? 'bg-primary-soft/60 font-medium text-foreground'
              : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
          )}
        >
          {t(`fidelity.${point.key}`)}
        </button>
      ))}
    </div>
  )
}
