import type { KeyboardEvent } from 'react'

/** Attribute the table's arrow-key navigation looks for. */
export const ROW_BUTTON = 'data-queue-row'

/** Arrow keys, Home and End move between the rows' main buttons (the table is one tab stop per row). */
export function moveFocus(e: KeyboardEvent<HTMLTableSectionElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(e.key)) return
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(`[${ROW_BUTTON}]`)]
  const at = items.indexOf(document.activeElement as HTMLElement)
  if (at < 0) return
  e.preventDefault()
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? items.length - 1
        : Math.min(items.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))
  items[next]?.focus()
}
