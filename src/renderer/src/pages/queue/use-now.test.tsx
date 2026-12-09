// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTicker, useNow } from './use-now'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('createTicker', () => {
  it('runs one interval for every subscriber and stops with the last one', () => {
    const setSpy = vi.spyOn(globalThis, 'setInterval')
    const clearSpy = vi.spyOn(globalThis, 'clearInterval')
    const ticker = createTicker(1000)
    const a = vi.fn()
    const b = vi.fn()
    const offA = ticker.subscribe(a)
    const offB = ticker.subscribe(b)
    expect(setSpy).toHaveBeenCalledTimes(1)
    expect(ticker.size()).toBe(2)

    vi.advanceTimersByTime(3000)
    expect(a).toHaveBeenCalledTimes(3)
    expect(b).toHaveBeenCalledTimes(3)

    offA()
    expect(clearSpy).not.toHaveBeenCalled()
    offB()
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    setSpy.mockRestore()
    clearSpy.mockRestore()
  })

  it('advances the snapshot on every tick', () => {
    const ticker = createTicker(1000)
    const off = ticker.subscribe(() => {})
    const first = ticker.getSnapshot()
    vi.advanceTimersByTime(1000)
    expect(ticker.getSnapshot()).toBe(first + 1000)
    off()
  })
})

describe('useNow', () => {
  function Rows({ active }: { active: boolean[] }): React.JSX.Element {
    return (
      <>
        {active.map((a, i) => (
          <Row key={i} active={a} />
        ))}
      </>
    )
  }
  function Row({ active }: { active: boolean }): React.JSX.Element {
    return <span data-testid="row">{useNow(active)}</span>
  }

  it('dozens of running rows share a single timer', () => {
    const { getAllByTestId, rerender } = render(<Rows active={Array(40).fill(true)} />)
    expect(vi.getTimerCount()).toBe(1)
    const before = Number(getAllByTestId('row')[0].textContent)
    act(() => vi.advanceTimersByTime(1000))
    const values = getAllByTestId('row').map((r) => Number(r.textContent))
    expect(new Set(values)).toEqual(new Set([before + 1000]))

    rerender(<Rows active={Array(40).fill(false)} />)
    expect(vi.getTimerCount()).toBe(0)
  })
})
