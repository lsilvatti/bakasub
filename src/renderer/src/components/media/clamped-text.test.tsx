// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@renderer/i18n'
import { ClampedText } from './clamped-text'

const view = (): ReturnType<typeof render> =>
  render(
    <I18nextProvider i18n={i18n}>
      <ClampedText>Long synopsis</ClampedText>
    </I18nextProvider>
  )

function overflow(scroll: number, client: number): void {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    value: scroll
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    value: client
  })
}

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

describe('ClampedText', () => {
  it('has no toggle when the text fits', () => {
    overflow(40, 40)
    view()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('clamps an overflowing text and toggles it, keeping the full text in the DOM', async () => {
    overflow(120, 60)
    view()
    const text = screen.getByText('Long synopsis')
    expect(text.className).toContain('line-clamp-3')
    await userEvent.click(screen.getByRole('button', { name: i18n.t('media.showMore') }))
    expect(text.className).not.toContain('line-clamp-3')
    expect(screen.getByRole('button', { name: i18n.t('media.showLess') })).toBeTruthy()
  })
})
