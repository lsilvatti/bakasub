// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { TranslationTimeline as Timeline } from '@shared/ipc-contract'
import { TranslationTimeline } from './translation-timeline'

afterEach(cleanup)

const base: Timeline = {
  total: 200,
  cached: [[150, 200]],
  translated: [
    [0, 40],
    [75, 100]
  ],
  failed: [[30, 31]],
  active: [
    [40, 75],
    [100, 140]
  ],
  lanes: [
    [0, 75],
    [75, 150]
  ]
}

const layers = (container: HTMLElement, layer: string): string[] =>
  [...container.querySelectorAll<HTMLElement>(`[data-layer="${layer}"]`)].map((el) =>
    `${el.style.left} ${el.style.width}`.trim()
  )

describe('TranslationTimeline', () => {
  it('draws each range where it sits in the episode and marks the cuts between lanes', () => {
    const { container } = render(
      <TranslationTimeline timeline={base} done={66} label="Progress" valueText="66 of 200 lines" />
    )
    const bar = screen.getByRole('progressbar', { name: 'Progress' })
    expect(bar.getAttribute('aria-valuenow')).toBe('66')
    expect(bar.getAttribute('aria-valuemax')).toBe('200')
    expect(bar.getAttribute('aria-valuetext')).toBe('66 of 200 lines')

    expect(layers(container, 'cached')).toEqual(['75% 25%'])
    expect(layers(container, 'translated')).toEqual(['0% 20%', '37.5% 12.5%'])
    expect(layers(container, 'active')).toEqual(['20% 17.5%', '50% 20%'])
    expect(layers(container, 'failed')).toEqual(['15% 0.5%'])
    expect(layers(container, 'cut')).toEqual(['37.5%'])
  })

  it('each lane grows on its own, keeping its element so the width animates', () => {
    const { container, rerender } = render(
      <TranslationTimeline timeline={base} done={66} label="Progress" valueText="" />
    )
    const first = container.querySelector('[data-layer="translated"]')
    rerender(
      <TranslationTimeline
        timeline={{
          ...base,
          translated: [
            [0, 40],
            [75, 120]
          ],
          active: [
            [40, 75],
            [120, 150]
          ]
        }}
        done={86}
        label="Progress"
        valueText=""
      />
    )
    expect(container.querySelector('[data-layer="translated"]')).toBe(first)
    expect(layers(container, 'translated')).toEqual(['0% 20%', '37.5% 22.5%'])
  })

  it('motion only when the system allows it', () => {
    const { container } = render(
      <TranslationTimeline timeline={base} done={66} label="Progress" valueText="" />
    )
    for (const el of container.querySelectorAll<HTMLElement>(
      '[data-layer]:not([data-layer="cut"])'
    ))
      for (const c of el.className.split(' '))
        if (/animate|transition|duration|ease/.test(c)) expect(c).toMatch(/^motion-safe:/)
  })

  it('one lane: no cuts', () => {
    const { container } = render(
      <TranslationTimeline
        timeline={{ ...base, lanes: [[0, 200]] }}
        done={66}
        label="Progress"
        valueText=""
      />
    )
    expect(layers(container, 'cut')).toEqual([])
  })
})
