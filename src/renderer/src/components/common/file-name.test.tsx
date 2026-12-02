// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { FileName } from './file-name'

describe('FileName', () => {
  it('keeps the full text and offers a break after each separator', () => {
    const { container } = render(<FileName text="High.School-Student[x265].mkv" />)
    expect(container.textContent).toBe('High.School-Student[x265].mkv')
    expect(container.querySelectorAll('wbr')).toHaveLength(3)
  })
})
