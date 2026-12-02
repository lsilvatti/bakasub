// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { StickyActions } from './sticky-actions'

describe('StickyActions', () => {
  it('pins the primary action to the bottom of the scrolling area', () => {
    render(
      <StickyActions>
        <button>Extract</button>
      </StickyActions>
    )
    const bar = screen.getByRole('button', { name: 'Extract' }).parentElement
    expect(bar?.className).toContain('sticky')
    expect(bar?.className).toContain('bottom-0')
  })
})
