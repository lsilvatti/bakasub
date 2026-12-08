// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const sonnerProps = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))

vi.mock('sonner', () => ({
  Toaster: (props: Record<string, unknown>) => {
    sonnerProps.current = props
    return null
  }
}))

import { Toaster } from './toaster'

afterEach(() => {
  cleanup()
  sonnerProps.current = null
  vi.unstubAllGlobals()
})

describe('Toaster', () => {
  it('positions toasts at bottom-right with safe-area offset on wide viewports', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    render(<Toaster />)
    expect(sonnerProps.current?.position).toBe('bottom-right')
    expect(sonnerProps.current?.offset).toEqual({
      bottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))'
    })
  })

  it('moves toasts to top-center on narrow viewports so bottom CTAs stay clear', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
    render(<Toaster />)
    expect(sonnerProps.current?.position).toBe('top-center')
    expect(sonnerProps.current?.offset).toMatchObject({
      top: 'calc(0.75rem + env(safe-area-inset-top, 0px))'
    })
  })
})
