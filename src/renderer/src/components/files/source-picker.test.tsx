// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vitest'
import type { BatchPlan } from '@shared/ipc-contract'
import { i18n } from '@renderer/i18n'
import { PlanNotices } from './source-picker'

const plan = (reason: string): BatchPlan => ({
  kind: 'pipeline',
  root: null,
  items: [],
  truncated: false,
  rejected: [{ path: '/anime/broken.mkv', reason }]
})

const show = (reason: string): void => {
  render(
    <I18nextProvider i18n={i18n}>
      <PlanNotices plan={plan(reason)} />
    </I18nextProvider>
  )
}

afterEach(async () => {
  cleanup()
  await act(() => i18n.changeLanguage('en'))
})

describe('PlanNotices: refused files', () => {
  it.each([
    ['extension', 'unsupported file type'],
    ['not-found', 'not found'],
    ['too-large', 'too large'],
    ['unreadable', 'no permission to read']
  ])('says why in words (%s)', (reason, text) => {
    show(reason)
    expect(screen.getByRole('listitem').textContent).toBe(`/anime/broken.mkv (${text})`)
  })

  it('follows the app language', async () => {
    await act(() => i18n.changeLanguage('pt-BR'))
    show('extension')
    expect(screen.getByRole('listitem').textContent).toBe(
      '/anime/broken.mkv (tipo de arquivo não aceito)'
    )
  })

  it('never shows an internal reason it does not know', () => {
    show('EPERM: operation not permitted')
    expect(screen.getByRole('listitem').textContent).toBe('/anime/broken.mkv (could not be read)')
  })
})
