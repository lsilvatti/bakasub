// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Collapse } from './collapse'

afterEach(cleanup)

describe('Collapse', () => {
  it('mounts the content only while open (closing is instant without motion)', () => {
    const { rerender } = render(
      <Collapse open={false} id="panel">
        <p>Inside</p>
      </Collapse>
    )
    expect(screen.queryByText('Inside')).toBeNull()

    rerender(
      <Collapse open id="panel">
        <p>Inside</p>
      </Collapse>
    )
    const panel = document.getElementById('panel')
    expect(panel?.dataset.state).toBe('open')
    expect(panel?.className).toContain('collapse-panel')
    expect(screen.getByText('Inside')).toBeTruthy()

    rerender(
      <Collapse open={false} id="panel">
        <p>Inside</p>
      </Collapse>
    )
    expect(screen.queryByText('Inside')).toBeNull()
  })

  it('keeps padding on the inner box, which `height: 0` cannot squash', () => {
    render(
      <Collapse open id="panel" className="py-3">
        <p>Inside</p>
      </Collapse>
    )
    expect(document.getElementById('panel')?.className).not.toContain('py-3')
    expect(screen.getByText('Inside').parentElement?.className).toContain('py-3')
  })
})
