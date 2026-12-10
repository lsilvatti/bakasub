export interface SummaryRow<S extends string> {
  step: S
  /** The step a click goes to, when it is not `step` (the step that shows the row). */
  goTo?: S
  label: string
  /** `null` = not decided yet: the row is left out (never a placeholder). */
  value: string | null
  /** The value (and detail) is subtitle data: file name or path, set in the data font. */
  mono?: boolean
  /** A short link-like word after the value, for a choice made for the user. */
  action?: string
  warn?: string
  detail?: string
}

/** Rows of a reached step (index ≤ `furthest`) that have a value. */
export function visibleRows<S extends string>(
  rows: readonly SummaryRow<S>[],
  steps: readonly S[],
  furthest: number
): (SummaryRow<S> & { value: string })[] {
  return rows.filter((r): r is SummaryRow<S> & { value: string } => {
    const i = steps.indexOf(r.step)
    return i !== -1 && i <= furthest && r.value !== null
  })
}
