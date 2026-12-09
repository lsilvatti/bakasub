// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import type { Preset, PresetInput } from '@shared/ipc-contract'
import { MAX_PRESET_FILE_BYTES, PRESETS_IMPORT_PATH } from '@shared/web-api'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { markWebApp, resetRuntime } from '@renderer/lib/runtime'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'
import { authSession } from '@renderer/web/auth'

const series: Preset = {
  id: 'builtin:series',
  builtin: true,
  name: 'Series',
  mediaType: 'series',
  temperature: 0.35,
  prompt: 'Natural dialogue.',
  glossary: [],
  copiedFrom: null,
  createdAt: null
}

const custom = (id: string, name: string, prompt: string): Preset => ({
  ...series,
  id,
  builtin: false,
  name,
  prompt,
  createdAt: '2026-11-19T00:00:00.000Z'
})

function setup(
  uiLanguage: 'en' | 'pt-BR' = 'en',
  initial: Preset[] = [series]
): {
  create: ReturnType<typeof vi.fn>
  duplicate: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  exp: ReturnType<typeof vi.fn>
  imp: ReturnType<typeof vi.fn>
} {
  let presets: Preset[] = initial
  const create = vi.fn(async (input: PresetInput) => {
    const p: Preset = {
      ...input,
      id: 'c1',
      builtin: false,
      copiedFrom: null,
      createdAt: '2026-11-19T00:00:00.000Z'
    }
    presets = [...presets, p]
    return { ok: true as const, data: p }
  })
  const duplicate = vi.fn(async () => {
    const p: Preset = {
      ...series,
      id: 'c2',
      builtin: false,
      name: 'Series (copy)',
      copiedFrom: series.id
    }
    presets = [...presets, p]
    return { ok: true as const, data: p }
  })
  const remove = vi.fn(async () => ({
    ok: false as const,
    error: { code: 'PRESET_IN_USE', message: 'x' }
  }))
  const exp = vi.fn(async () => ok({ path: '/out/presets.json', count: 1 }))
  const imp = vi.fn(async () =>
    ok({
      path: '/in/p.json',
      imported: [{ ...series, id: 'c3', builtin: false, name: 'Imported one' }],
      skipped: [{ index: 1, name: 'Series', reason: 'name-taken' }]
    })
  )
  installFakeApi({
    jobs: { list: () => ok([]) },
    sidecars: {
      check: () =>
        ok({
          checkedAt: '',
          manifestUpdatedAt: '',
          offline: false,
          installDir: '',
          tools: [],
          ready: true
        })
    },
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      get: () => ok({ ...onboardedSettings, 'ui.language': uiLanguage })
    },
    presets: {
      list: async () => ok(presets),
      create,
      duplicate,
      delete: remove,
      export: exp,
      import: imp
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/presets'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { create, duplicate, remove, exp, imp }
}

afterEach(() => {
  cleanup()
  resetRuntime()
  authSession.reset('unknown')
  vi.unstubAllGlobals()
})

describe('Presets', () => {
  it('built-ins are read-only; duplicating opens the editable copy', async () => {
    const { duplicate } = setup()
    expect(await screen.findByText(/Built-in presets cannot be changed/)).toBeTruthy()
    // A summary, not a form: no fields, no Save, and the nearest fidelity (0.35 -> Balanced).
    expect(screen.queryByRole('button', { name: 'Save preset' })).toBeNull()
    expect(screen.queryByLabelText('Name')).toBeNull()
    expect(screen.getByText('Balanced')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate to edit' }))
    expect(duplicate).toHaveBeenCalledWith('builtin:series', 'Series (copy)')
    expect(await screen.findByText('Copied from Series')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save preset' })).toBeTruthy()
  })

  it('new preset: validation shows what to fix, then it saves trimmed', async () => {
    const { create } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'New preset' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    await userEvent.type(screen.getByLabelText('Term 1'), 'Frieren')
    await userEvent.click(screen.getByRole('button', { name: 'Save preset' }))
    expect(screen.getByText('Required.')).toBeTruthy()
    expect(screen.getByText('Add a translation or a rule.')).toBeTruthy()
    expect(create).not.toHaveBeenCalled()

    await userEvent.type(screen.getByLabelText('Name'), ' Anime ')
    await userEvent.type(screen.getByLabelText('Rule 1'), 'keep the name')
    await userEvent.click(screen.getByRole('button', { name: 'Save preset' }))
    expect(create).toHaveBeenCalledWith({
      name: 'Anime',
      mediaType: 'Series',
      temperature: 0.4,
      prompt: '',
      glossary: [{ source: 'Frieren', rule: 'keep the name' }]
    })
  })

  it('fidelity: three points; the exact number lives under Advanced, in the app language', async () => {
    const { create } = setup('pt-BR')
    await userEvent.click(await screen.findByRole('button', { name: 'Novo preset' }))
    expect(screen.getByRole('radio', { name: 'Equilibrado' }).getAttribute('aria-checked')).toBe(
      'true'
    )
    await userEvent.click(screen.getByRole('radio', { name: 'Livre' }))
    await userEvent.click(screen.getByRole('button', { name: 'Avançado' }))
    const field = screen.getByLabelText('Temperatura (número)') as HTMLInputElement
    expect(field.value).toBe('0,8')
    await userEvent.click(screen.getByRole('radio', { name: 'Fiel' }))
    expect(field.value).toBe('0,2')
    await userEvent.clear(field)
    await userEvent.type(field, '0.7')
    await userEvent.type(screen.getByLabelText('Nome'), 'Anime')
    await userEvent.click(screen.getByRole('button', { name: 'Salvar preset' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ temperature: 0.7 }))
    // 0.7 is nearest to Livre (0.8), but the saved number stays exact.
    expect(screen.getByRole('radio', { name: 'Livre' }).getAttribute('aria-checked')).toBe('true')
  })

  it('recommends English prompts on editable presets without blocking a non-English one', async () => {
    const { create } = setup()
    // Built-in summary: nothing to write, so no tip.
    expect(await screen.findByText(/Built-in presets cannot be changed/)).toBeTruthy()
    expect(screen.queryByText(/Write these in English/)).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'New preset' }))
    const tip = screen.getByText(/Write these in English/)
    expect(tip.closest('.text-destructive')).toBeNull()
    await userEvent.type(screen.getByLabelText('Name'), 'Anime')
    await userEvent.type(screen.getByLabelText('Style instructions'), 'Mantenha os honoríficos.')
    await userEvent.click(screen.getByRole('button', { name: 'Save preset' }))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: 'Mantenha os honoríficos.' })
    )
  })

  it('deleting a preset in use explains why it was refused', async () => {
    const { remove } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate to edit' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(remove).toHaveBeenCalledWith('c2')
    expect(await screen.findByText(/A queued or running job uses this preset/)).toBeTruthy()
  })

  it('exports one preset from its own action; import reports what was skipped', async () => {
    const { exp, imp } = setup()
    expect(screen.queryByRole('checkbox')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Export' }))
    expect(exp).toHaveBeenCalledWith(['builtin:series'])

    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await userEvent.click(await screen.findByLabelText('Skip it'))
    await userEvent.click(screen.getByRole('button', { name: 'Choose file' }))
    expect(imp).toHaveBeenCalledWith('skip')
    expect(await screen.findByText('Imported 1 preset.')).toBeTruthy()
    expect(screen.getByText('name already exists')).toBeTruthy()
  })

  it('the list does not repeat the type of a built-in preset', async () => {
    setup()
    const row = (await screen.findByRole('button', { name: 'Series' })) as HTMLElement
    expect(row.textContent).toBe('Series')
  })

  it('adding and removing glossary rows never submits the form', async () => {
    const { create } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'New preset' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    expect(screen.getByLabelText('Term 2')).toBeTruthy()
    // No validation messages: nothing was submitted.
    expect(screen.queryByText('Required.')).toBeNull()
    expect(screen.queryByText('Enter the term.')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Remove entry 2' }))
    expect(screen.queryByLabelText('Term 2')).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })

  it('web mode: shows Export and imports a .json file via <input type="file">', async () => {
    markWebApp()
    authSession.reset('authenticated')
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              path: 'my-presets.json',
              imported: [{ ...series, id: 'c4', builtin: false, name: 'Web imported' }],
              skipped: [{ index: 1, name: 'Series', reason: 'name-taken' }]
            }
          })
        )
    )
    vi.stubGlobal('fetch', fetchMock)

    const { exp, imp } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Export' }))
    expect(exp).toHaveBeenCalledWith(['builtin:series'])

    await userEvent.click(screen.getByRole('button', { name: 'Import' }))
    await userEvent.click(await screen.findByLabelText('Skip it'))
    const fileInput = screen.getByLabelText('Choose file', {
      selector: 'input[type="file"]'
    }) as HTMLInputElement
    const file = new File(
      ['{"format":"bakasub-presets","version":1,"presets":[]}'],
      'my-presets.json',
      {
        type: 'application/json'
      }
    )
    await userEvent.upload(fileInput, file)

    expect(imp).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledWith(PRESETS_IMPORT_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: '{"format":"bakasub-presets","version":1,"presets":[]}',
        onConflict: 'skip',
        fileName: 'my-presets.json'
      })
    })
    expect(await screen.findByText('Imported 1 preset.')).toBeTruthy()
    expect(screen.getByText('name already exists')).toBeTruthy()
  })

  it('web mode: rejects preset files larger than MAX_PRESET_FILE_BYTES without uploading', async () => {
    markWebApp()
    authSession.reset('authenticated')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }))
    const fileInput = screen.getByLabelText('Choose file', {
      selector: 'input[type="file"]'
    }) as HTMLInputElement
    const big = new File(['x'.repeat(MAX_PRESET_FILE_BYTES + 1)], 'huge.json', {
      type: 'application/json'
    })
    await userEvent.upload(fileInput, big)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(await screen.findByText(/This is not a BakaSub presets file/)).toBeTruthy()
  })

  it('mobile preset selector switches presets and scrolls the editor into view under lg', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    vi.stubGlobal(
      'matchMedia',
      vi.fn(
        () =>
          ({
            matches: true,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn()
          }) as unknown as MediaQueryList
      )
    )
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })

    setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Duplicate to edit' }))
    expect(await screen.findByText('Copied from Series')).toBeTruthy()

    const selector = screen.getByRole('combobox', { name: 'Choose a preset' })
    await userEvent.click(selector)
    await userEvent.click(await screen.findByRole('option', { name: 'Series' }))

    expect(await screen.findByText(/Built-in presets cannot be changed/)).toBeTruthy()
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest' })
  })

  it('renders mobile labels on glossary rows and a 3-column grid on fidelity control', async () => {
    setup()
    await userEvent.click(await screen.findByRole('button', { name: 'New preset' }))
    const radiogroup = screen.getByRole('radiogroup', { name: 'Fidelity' })
    expect(radiogroup.className).toContain('grid-cols-3')
    expect(radiogroup.className).toContain('sm:inline-flex')

    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    const termInput = screen.getByLabelText('Term 1')
    const termLabel = termInput.parentElement?.querySelector('span')
    expect(termLabel?.textContent).toBe('Term')
    expect(termLabel?.className).toContain('sm:hidden')
  })

  it('splits list and editor only from lg and keeps long names inside the 16rem track', async () => {
    setup()
    const aside = (await screen.findByRole('button', { name: 'Series' })).closest(
      'aside'
    ) as HTMLElement
    const list = aside.querySelector('ul') as HTMLElement
    const layout = aside.parentElement as HTMLElement
    expect(layout.className).toContain('lg:grid-cols-[16rem_minmax(0,1fr)]')
    expect(layout.className).not.toContain('md:grid-cols')
    expect(aside.className).toContain('min-w-0')
    expect(list.className).toContain('min-w-0')
    expect(list.closest('section')?.className).toContain('min-w-0')
    const name = list.querySelector('li button span') as HTMLElement
    expect(name.className).toContain('truncate')
    expect(name.closest('li')?.className).toContain('min-w-0')
  })

  it('switching presets keeps unsaved edits, marks them in the list and discards on request', async () => {
    setup('en', [series, custom('c1', 'Mine A', 'Old A'), custom('c2', 'Mine B', 'Old B')])
    await userEvent.click(await screen.findByRole('button', { name: /^Mine A/ }))
    const prompt = screen.getByLabelText('Style instructions')
    await userEvent.clear(prompt)
    await userEvent.type(prompt, 'New A')
    expect(screen.getByRole('button', { name: /^Mine A.*Unsaved changes/ })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: /^Mine B/ }))
    expect((screen.getByLabelText('Style instructions') as HTMLTextAreaElement).value).toBe('Old B')
    await userEvent.click(screen.getByRole('button', { name: /^Mine A.*Unsaved changes/ }))
    expect((screen.getByLabelText('Style instructions') as HTMLTextAreaElement).value).toBe('New A')

    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect((screen.getByLabelText('Style instructions') as HTMLTextAreaElement).value).toBe('Old A')
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })

  it('editing back to the saved values leaves no draft behind', async () => {
    setup('en', [series, custom('c1', 'Mine A', 'Old A')])
    await userEvent.click(await screen.findByRole('button', { name: /^Mine A/ }))
    const prompt = screen.getByLabelText('Style instructions')
    await userEvent.type(prompt, '!')
    expect(screen.getByRole('button', { name: /^Mine A.*Unsaved changes/ })).toBeTruthy()
    await userEvent.type(prompt, '{Backspace}')
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })

  it('leaving for the queue and coming back keeps the new preset draft until it is saved', async () => {
    const { create } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'New preset' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Anime')
    await userEvent.click(screen.getByRole('button', { name: 'Add entry' }))
    await userEvent.type(screen.getByLabelText('Term 1'), 'Frieren')

    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    await userEvent.click(within(nav).getByRole('link', { name: /Queue/ }))
    expect(screen.queryByLabelText('Name')).toBeNull()
    await userEvent.click(within(nav).getByRole('link', { name: 'Presets' }))

    expect(((await screen.findByLabelText('Name')) as HTMLInputElement).value).toBe('Anime')
    expect((screen.getByLabelText('Term 1') as HTMLInputElement).value).toBe('Frieren')
    expect(screen.getByRole('button', { name: 'New preset, Unsaved changes' })).toBeTruthy()

    await userEvent.type(screen.getByLabelText('Translation 1'), 'Frieren')
    await userEvent.click(screen.getByRole('button', { name: 'Save preset' }))
    expect(create).toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'New preset' })).toBeTruthy()
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })
})
