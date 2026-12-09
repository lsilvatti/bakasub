// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import { NO_CLEANUP } from '@renderer/lib/cleanup'
import { CleanupOptions } from './cleanup-options'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const box = (name: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('checkbox', { name })

const NAMES = [
  'Remove hearing-impaired text',
  'Keep song lyrics',
  'Remove style tags',
  'Remove emoji'
]

describe('CleanupOptions', () => {
  it('is a named group with the three cleanups off', () => {
    render(<CleanupOptions value={NO_CLEANUP} support="full" onChange={vi.fn()} />)
    expect(screen.getByRole('group', { name: 'Subtitle cleanup' })).toBeTruthy()
    for (const name of ['Remove hearing-impaired text', 'Remove style tags', 'Remove emoji'])
      expect(box(name).getAttribute('aria-checked')).toBe('false')
  })

  it('warns that text in brackets and parentheses is removed', () => {
    render(<CleanupOptions value={NO_CLEANUP} support="full" onChange={vi.fn()} />)
    const id = box('Remove hearing-impaired text').getAttribute('aria-describedby')!
    expect(document.getElementById(id)?.textContent).toMatch(/\[brackets\].*\(parentheses\)/)
  })

  it('"keep song lyrics" only applies with the hearing-impaired removal', async () => {
    const onChange = vi.fn()
    const view = render(<CleanupOptions value={NO_CLEANUP} support="full" onChange={onChange} />)
    expect(box('Keep song lyrics').disabled).toBe(true)
    await userEvent.click(box('Remove hearing-impaired text'))
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_CLEANUP, hearingImpaired: true })
    view.rerender(
      <CleanupOptions
        value={{ ...NO_CLEANUP, hearingImpaired: true }}
        support="full"
        onChange={onChange}
      />
    )
    expect(box('Keep song lyrics').disabled).toBe(false)
    expect(box('Keep song lyrics').getAttribute('aria-checked')).toBe('true')
    await userEvent.click(box('Keep song lyrics'))
    expect(onChange).toHaveBeenLastCalledWith({
      ...NO_CLEANUP,
      hearingImpaired: true,
      keepLyrics: false
    })
  })

  it('each remaining option toggles on its own', async () => {
    const onChange = vi.fn()
    render(<CleanupOptions value={NO_CLEANUP} support="full" onChange={onChange} />)
    await userEvent.click(box('Remove style tags'))
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_CLEANUP, removeTags: true })
    await userEvent.click(box('Remove emoji'))
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_CLEANUP, removeEmoji: true })
  })

  it('ASS/SSA input: everything disabled and off, with the reason in text', () => {
    render(
      <CleanupOptions
        value={{
          hearingImpaired: true,
          keepLyrics: true,
          removeTags: true,
          removeEmoji: true
        }}
        support="none"
        onChange={vi.fn()}
      />
    )
    for (const name of NAMES) {
      expect(box(name).disabled).toBe(true)
      expect(box(name).getAttribute('aria-checked')).toBe('false')
    }
    const group = screen.getByRole('group', { name: 'Subtitle cleanup' })
    const id = group.getAttribute('aria-describedby')!
    expect(document.getElementById(id)?.textContent).toBe(
      'Not available for ASS and SSA subtitles, to keep their positioning intact.'
    )
  })

  it('mixed batch: enabled, saying that ASS and SSA files are not changed', () => {
    render(<CleanupOptions value={NO_CLEANUP} support="partial" onChange={vi.fn()} />)
    expect(screen.getByText('ASS and SSA files are not changed.')).toBeTruthy()
    expect(box('Remove emoji').disabled).toBe(false)
  })

  it('reads in Portuguese', async () => {
    await i18n.changeLanguage('pt-BR')
    render(<CleanupOptions value={NO_CLEANUP} support="partial" onChange={vi.fn()} />)
    expect(screen.getByRole('group', { name: 'Limpeza da legenda' })).toBeTruthy()
    expect(box('Remover descrições para surdos')).toBeTruthy()
    expect(box('Manter letras de música')).toBeTruthy()
    expect(box('Remover tags de estilo')).toBeTruthy()
    expect(box('Remover emojis')).toBeTruthy()
    expect(screen.getByText('Arquivos ASS e SSA não são alterados.')).toBeTruthy()
  })
})
