// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
    expect(bar?.className).toContain('bottom-3')
    expect(bar?.className).toContain('-mx-3.5')
    expect(bar?.className).toContain('sm:-mx-5')
  })
})

describe('StickyActions fade', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame'] }))
  const rect = (bottom: number): DOMRect => ({ bottom }) as DOMRect

  it('fades the content above only while the card goes on below the bar', () => {
    const { container } = render(
      <section>
        <StickyActions>
          <button>Create</button>
        </StickyActions>
      </section>
    )
    const card = container.querySelector('section') as HTMLElement
    const bar = screen.getByRole('button', { name: 'Create' }).parentElement as HTMLElement
    expect(bar.dataset.pinned).toBeUndefined()

    card.getBoundingClientRect = () => rect(900)
    bar.getBoundingClientRect = () => rect(600)
    act(() => {
      document.dispatchEvent(new Event('scroll'))
      vi.runAllTimers()
    })
    expect(bar.dataset.pinned).toBe('true')
    expect(bar.className).toContain('-mx-[calc(0.875rem+1px)]')
    expect(bar.className).toContain('sm:-mx-[calc(1.25rem+1px)]')
  })
})
