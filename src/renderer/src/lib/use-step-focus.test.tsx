// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useStepFocus } from './use-step-focus'

afterEach(cleanup)

function Wizard({ step }: { step: string }): React.JSX.Element {
  const title = useStepFocus<HTMLHeadingElement>(step)
  return (
    <main>
      <div>
        <h2 ref={title} tabIndex={-1}>
          {step}
        </h2>
      </div>
    </main>
  )
}

describe('useStepFocus', () => {
  it('leaves the page alone when it opens', () => {
    const { rerender } = render(<Wizard step="file" />)
    const main = screen.getByRole('main')
    main.scrollTop = 500
    rerender(<Wizard step="file" />)
    expect(main.scrollTop).toBe(500)
    expect(document.activeElement).toBe(document.body)
  })

  it('opens every other step at the top, with focus on its title, both ways', () => {
    const { rerender } = render(<Wizard step="preset" />)
    const main = screen.getByRole('main')
    for (const step of ['output', 'preset']) {
      main.scrollTop = 500
      rerender(<Wizard step={step} />)
      expect(main.scrollTop).toBe(0)
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: step }))
    }
  })
})
