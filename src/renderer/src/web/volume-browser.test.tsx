// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VolumeListing } from '@shared/web-api'
import { FileDrop } from '@renderer/components/files/file-drop'
import { i18n } from '@renderer/i18n'
import { markWebApp, resetRuntime } from '@renderer/lib/runtime'
import { pickBridge, type PickResult } from './pick-bridge'
import { VolumeBrowserHost } from './volume-browser'
import { crumbsOf } from './volumes'

const folders: Record<string, VolumeListing> = {
  '': {
    path: null,
    parent: null,
    root: null,
    entries: [
      { name: '/media', path: '/media', kind: 'folder' },
      { name: '/output', path: '/output', kind: 'folder' },
      { name: '/nas', path: '/nas', kind: 'folder' }
    ],
    truncated: false,
    writable: false
  },
  '/media': {
    path: '/media',
    parent: null,
    root: '/media',
    entries: [
      { name: 'Show', path: '/media/Show', kind: 'folder' },
      { name: 'ep01.mkv', path: '/media/ep01.mkv', kind: 'file', size: 1_572_864 },
      { name: 'ep02.mkv', path: '/media/ep02.mkv', kind: 'file', size: 10 }
    ],
    truncated: false,
    writable: true
  },
  '/nas': {
    path: '/nas',
    parent: null,
    root: '/nas',
    entries: [
      { name: 'ep0001.mkv', path: '/nas/ep0001.mkv', kind: 'file', size: 1 },
      { name: 'ep0002.mkv', path: '/nas/ep0002.mkv', kind: 'file', size: 1 }
    ],
    truncated: true,
    writable: true
  },
  '/output': {
    path: '/output',
    parent: null,
    root: '/output',
    entries: [],
    truncated: false,
    writable: false
  }
}

function mount(): void {
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <VolumeBrowserHost />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const params = new URL(url, 'http://x').searchParams
      const path = params.get('path') ?? ''
      const query = params.get('query')
      if (path === '/nas' && query)
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              ...folders['/nas'],
              truncated: false,
              entries: [{ name: 'Zeta Special.mkv', path: '/nas/zeta.mkv', kind: 'file', size: 1 }]
            }
          })
        )
      return new Response(JSON.stringify({ ok: true, data: folders[path] }))
    })
  )
})
afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  resetRuntime()
  await act(() => i18n.changeLanguage('en'))
})

const ask = (request: Parameters<typeof pickBridge.request>[0]): Promise<PickResult> => {
  let p!: Promise<PickResult>
  act(() => {
    p = pickBridge.request(request)
  })
  return p
}

describe('VolumeBrowser', () => {
  it('browses from the roots and returns the files picked', async () => {
    mount()
    const result = ask({ mode: 'files', kind: 'media', multiple: true })
    expect(await screen.findByRole('dialog', { name: 'Choose files' })).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Open /media' }))
    expect(await screen.findByText('1.5 MB')).toBeTruthy()
    const choose = screen.getByRole('button', { name: 'Choose 0 files' }) as HTMLButtonElement
    expect(choose.disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all files' }))
    expect(screen.getByText('2 files selected')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Choose 2 files' }))
    expect(await result).toEqual(['/media/ep01.mkv', '/media/ep02.mkv'])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('cancelling resolves null', async () => {
    mount()
    const result = ask({ mode: 'folder' })
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await result).toBeNull()
  })

  it('a read-only folder is flagged, since outputs are saved next to the source', async () => {
    mount()
    const result = ask({ mode: 'folder' })
    fireEvent.click(await screen.findByRole('button', { name: 'Open /output' }))
    expect(
      await screen.findByText(
        'This folder is read-only, so BakaSub cannot save next to these files.'
      )
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Server folders' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open /media' }))
    expect(await screen.findByText('1.5 MB')).toBeTruthy()
    expect(
      screen.queryByText('This folder is read-only, so BakaSub cannot save next to these files.')
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Choose this folder' }))
    expect(await result).toBe('/media')
  })

  it('single-file mode selects on one tap and highlights Choose without needing double-click', async () => {
    mount()
    const result = ask({ mode: 'files', kind: 'media', multiple: false })
    await screen.findByRole('dialog')
    const openMedia = screen.queryByRole('button', { name: 'Open /media' })
    if (openMedia) fireEvent.click(openMedia)
    const ep = await screen.findByRole('button', { name: /ep01\.mkv/ })
    expect(ep.className).toContain('min-h-11')
    const choose = screen.getByRole('button', { name: 'Choose' }) as HTMLButtonElement
    expect(choose.disabled).toBe(true)
    expect(choose.dataset.highlighted).toBeUndefined()

    fireEvent.click(ep)
    expect(ep.getAttribute('aria-pressed')).toBe('true')
    expect(choose.disabled).toBe(false)
    expect(choose.dataset.highlighted).toBe('true')

    fireEvent.click(choose)
    expect(await result).toEqual(['/media/ep01.mkv'])
  })

  it('keeps the footer outside the scroll: only the listing scrolls inside the dialog', async () => {
    mount()
    const result = ask({ mode: 'files', kind: 'media', multiple: false })
    const dialog = await screen.findByRole('dialog')
    expect(dialog.className).toContain('flex-col')
    expect(dialog.className).toContain('overflow-hidden')
    expect(dialog.className).not.toContain('overflow-y-auto')
    const listing = screen.getByTestId('volume-listing')
    expect(listing.className).toContain('min-h-0')
    expect(listing.className).toContain('flex-1')
    expect(listing.className).toContain('overflow-y-auto')
    const footer = screen.getByRole('button', { name: 'Choose' }).parentElement!
    expect(listing.contains(footer)).toBe(false)
    expect(footer.className).toContain('shrink-0')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await result).toBeNull()
  })

  it('filters the listed names locally, ignoring case', async () => {
    mount()
    const result = ask({ mode: 'files', kind: 'media', multiple: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Server folders' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open /media' }))
    expect(await screen.findByText('1.5 MB')).toBeTruthy()
    const filter = screen.getByRole('searchbox', { name: 'Filter by name' })
    fireEvent.change(filter, { target: { value: 'EP02' } })
    expect(screen.queryByText('ep01.mkv')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open Show' })).toBeNull()
    expect(screen.getByText('ep02.mkv')).toBeTruthy()
    fireEvent.change(filter, { target: { value: 'nothing' } })
    expect(screen.getByText('No items with “nothing” in the name.')).toBeTruthy()
    expect(vi.mocked(fetch).mock.calls.some(([u]) => String(u).includes('query='))).toBe(false)
    // Opening a folder clears the filter.
    fireEvent.change(filter, { target: { value: 'show' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open Show' }))
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await result).toBeNull()
  })

  it('asks the server to search a folder it listed partially', async () => {
    mount()
    const result = ask({ mode: 'files', kind: 'media', multiple: false })
    fireEvent.click(await screen.findByRole('button', { name: 'Server folders' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open /nas' }))
    expect(await screen.findByText(/Filter by name to search the whole folder\./)).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Filter by name' }), {
      target: { value: 'special' }
    })
    expect(screen.getByText('Searching the whole folder…')).toBeTruthy()
    const found = await screen.findByRole('button', { name: /Zeta Special\.mkv/ })
    const urls = vi.mocked(fetch).mock.calls.map(([u]) => String(u))
    expect(urls.some((u) => u.includes('path=%2Fnas') && u.includes('query=special'))).toBe(true)
    fireEvent.click(found)
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }))
    expect(await result).toEqual(['/nas/zeta.mkv'])
  })

  it('speaks Portuguese', async () => {
    await act(() => i18n.changeLanguage('pt-BR'))
    mount()
    const result = ask({ mode: 'files', kind: 'subtitle', multiple: false })
    expect(
      await screen.findByRole('dialog', { name: 'Escolha um arquivo de legenda' })
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(await result).toBeNull()
  })
})

describe('crumbsOf', () => {
  it('splits the path under its root', () => {
    expect(crumbsOf('/media', '/media/Show/Season 1')).toEqual([
      { name: '/media', path: '/media' },
      { name: 'Show', path: '/media/Show' },
      { name: 'Season 1', path: '/media/Show/Season 1' }
    ])
  })
})

describe('FileDrop in the browser', () => {
  it('refuses dropped files with an explanation', () => {
    markWebApp()
    render(
      <I18nextProvider i18n={i18n}>
        <FileDrop path={null} onFile={vi.fn()} />
      </I18nextProvider>
    )
    expect(screen.getByText('Choose from the server folders')).toBeTruthy()
    fireEvent.drop(screen.getByText('Choose from the server folders').parentElement!, {
      dataTransfer: { files: [new File([], 'ep.mkv')] }
    })
    expect(screen.getByRole('alert').textContent).toBe(
      'Dragging files from your computer does not work in the browser. Choose them from the server folders.'
    )
  })
})
