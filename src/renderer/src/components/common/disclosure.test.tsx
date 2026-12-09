// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Disclosure } from './disclosure'

afterEach(cleanup)

describe('Disclosure', () => {
  it('toggles its content from a button that reports the state', () => {
    render(
      <Disclosure summary="Details">
        <p>Inside</p>
      </Disclosure>
    )
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Inside')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Inside')).toBeTruthy()
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toBeTruthy()

    fireEvent.click(toggle)
    expect(screen.queryByText('Inside')).toBeNull()
  })

  it('opens when forced open, then leaves the choice to the person', () => {
    const { rerender } = render(
      <Disclosure summary="Advanced" open={false}>
        <p>Inside</p>
      </Disclosure>
    )
    rerender(
      <Disclosure summary="Advanced" open>
        <p>Inside</p>
      </Disclosure>
    )
    expect(screen.getByRole('button', { name: 'Advanced' }).getAttribute('aria-expanded')).toBe(
      'true'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    rerender(
      <Disclosure summary="Advanced" open>
        <p>Inside</p>
      </Disclosure>
    )
    expect(screen.queryByText('Inside')).toBeNull()
  })
})
