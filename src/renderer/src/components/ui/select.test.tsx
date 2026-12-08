// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select'

afterEach(cleanup)

const LONG_ID = 'some-provider/a-very-long-model-identifier-without-spaces-that-overflows-phones'

describe('Select', () => {
  it('clamps the open list to the viewport and lets long items wrap', () => {
    render(
      <Select defaultOpen value={LONG_ID}>
        <SelectTrigger aria-label="Model">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={LONG_ID}>{LONG_ID}</SelectItem>
        </SelectContent>
      </Select>
    )

    const listbox = screen.getByRole('listbox')
    expect(listbox.className).toContain(
      'max-w-[min(var(--radix-select-content-available-width),calc(100vw-1.5rem))]'
    )
    expect(listbox.className).toContain('min-w-(--radix-select-trigger-width)')

    const option = screen.getByRole('option')
    expect(option.className).toContain('min-w-0')
    // overflow-wrap is inherited by the item text (Radix drops className on ItemText).
    expect(option.className).toContain('wrap-anywhere')
    expect(option.textContent).toBe(LONG_ID)
  })

  it('lets the trigger label shrink so it truncates inside narrow containers', () => {
    render(
      <Select value={LONG_ID}>
        <SelectTrigger aria-label="Model" className="max-w-full">
          <SelectValue placeholder="—" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={LONG_ID}>{LONG_ID}</SelectItem>
        </SelectContent>
      </Select>
    )

    const trigger = screen.getByRole('combobox', { name: 'Model' })
    expect(trigger.className).toContain('max-w-full')
    expect(trigger.querySelector('span.min-w-0.truncate')).not.toBeNull()
  })
})
