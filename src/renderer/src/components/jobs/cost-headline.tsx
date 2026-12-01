import { cn } from '@renderer/lib/utils'

/** The largest thing on a cost review. */
export function CostHeadline({
  label,
  value,
  amount = false,
  hint
}: {
  label: string
  value: string
  /** `value` is money: monospace, tabular numbers. */
  amount?: boolean
  hint?: string
}): React.JSX.Element {
  return (
    <div className="grid gap-0.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-3xl font-semibold', amount && 'font-mono tabular-nums')}>{value}</p>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
