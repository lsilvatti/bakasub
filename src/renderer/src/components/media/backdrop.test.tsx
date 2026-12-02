// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Backdrop } from './backdrop'

const images = (): HTMLImageElement[] => [...document.querySelectorAll('img')]
const opacity = (img: HTMLImageElement): string => img.style.opacity

afterEach(cleanup)

describe('Backdrop', () => {
  it('keeps the previous artwork until the new one has loaded, then crossfades', () => {
    const { rerender } = render(<Backdrop url="a.jpg" />)
    fireEvent.load(images()[0])
    expect(opacity(images()[0])).toBe('0.55')

    rerender(<Backdrop url="b.jpg" />)
    // Both on screen: the old one still visible, the new one waiting for its load.
    expect(images().map((i) => i.getAttribute('src'))).toEqual(['a.jpg', 'b.jpg'])
    expect(opacity(images()[0])).toBe('0.55')
    expect(opacity(images()[1])).toBe('0')

    fireEvent.load(images()[1])
    expect(opacity(images()[0])).toBe('0')
    expect(opacity(images()[1])).toBe('0.55')
  })

  it('drops an artwork that never loaded when another one is asked for', () => {
    const { rerender } = render(<Backdrop url="a.jpg" />)
    rerender(<Backdrop url="b.jpg" />)
    expect(images().map((i) => i.getAttribute('src'))).toEqual(['b.jpg'])
  })

  it('shows nothing without artwork', () => {
    const { container } = render(<Backdrop url={undefined} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('Backdrop dim', () => {
  it('shows the history artwork at about half the opacity', () => {
    render(<Backdrop url="a.jpg" dim />)
    fireEvent.load(images()[0])
    expect(opacity(images()[0])).toBe('0.28')
  })
})
