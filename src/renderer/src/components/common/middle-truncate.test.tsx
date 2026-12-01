// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MiddleTruncate } from './middle-truncate'

afterEach(cleanup)

describe('MiddleTruncate', () => {
  it('keeps the episode marker and the extension in the fixed end', () => {
    const name = 'Starlight.Courier.S01E08.1080p.WEB-DL.mkv'
    const { container } = render(<MiddleTruncate text={name} />)
    const [head, end] = container.querySelectorAll('span > span')
    expect(end.textContent).toBe('S01E08.1080p.WEB-DL.mkv')
    expect(head.textContent).toBe('Starlight.Courier.')
    expect(screen.getByTitle(name)).toBeTruthy()
  })

  it('falls back to the plain tail without an episode marker', () => {
    const { container } = render(<MiddleTruncate text="Paper.Lanterns.2019.720p.BluRay.en.srt" />)
    const [, end] = container.querySelectorAll('span > span')
    expect(end.textContent).toHaveLength(18)
  })
})
