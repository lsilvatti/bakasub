import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDecimal, parseDecimal } from '@renderer/lib/format'
import { Input } from './input'

/**
 * Number field that follows the app language. A native `type="number"` formats by the system
 * locale, so this is a text field: it takes a comma or a dot and keeps the arrow keys stepping.
 * The value is the typed text; read it with `parseDecimal`.
 */
export function DecimalInput({
  value,
  min,
  max,
  step = 1,
  onValueChange,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'min' | 'max' | 'step' | 'onChange' | 'type'> & {
  value: string
  min: number
  max: number
  /** Whole numbers when 1 or more: the on-screen keyboard then has no separator. */
  step?: number
  onValueChange: (text: string) => void
}): React.JSX.Element {
  const { i18n } = useTranslation()
  const parsed = parseDecimal(value)

  const nudge = (direction: 1 | -1): void => {
    // Empty or unreadable text starts from the minimum.
    const next = Number.isNaN(parsed) ? min : parsed + direction * step
    // Rounds away the binary noise of decimal steps (0.1 + 0.2).
    const clean = Math.round(Math.min(max, Math.max(min, next)) * 1e6) / 1e6
    onValueChange(formatDecimal(clean, i18n.language, { grouping: false }))
  }

  return (
    <Input
      {...props}
      type="text"
      role="spinbutton"
      inputMode={step >= 1 ? 'numeric' : 'decimal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Number.isNaN(parsed) ? undefined : parsed}
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
      onKeyDown={(e) => {
        const direction = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : null
        if (direction && !props.readOnly) {
          e.preventDefault()
          nudge(direction)
        }
        props.onKeyDown?.(e)
      }}
    />
  )
}
