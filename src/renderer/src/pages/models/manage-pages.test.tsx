// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelList, PublicSettings } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const catalog: ModelList = {
  fetchedAt: '2026-11-19T00:00:00.000Z',
  offline: false,
  recommended: ['a/b'],
  models: [
    {
      id: 'a/b',
      name: 'Model AB',
      contextLength: 200_000,
      maxCompletionTokens: null,
      isModerated: false,
      pricing: { prompt: 1e-6, completion: 2e-6 },
      structuredOutputs: true,
      responseFormat: true,
      episodeCost: 0.0194
    },
    {
      id: 'c/d:free',
      name: 'Model CD',
      contextLength: 8_000,
      maxCompletionTokens: null,
      isModerated: false,
      pricing: { prompt: 0, completion: 0 },
      structuredOutputs: false,
      responseFormat: true,
      episodeCost: 0
    }
  ]
}

function setup(
  path: string,
  settings: PublicSettings
): {
  update: ReturnType<typeof vi.fn>
  list: ReturnType<typeof vi.fn>
} {
  let s = settings
  const update = vi.fn(async (patch: Partial<PublicSettings>) => {
    s = { ...s, ...patch }
    return { ok: true as const, data: s }
  })
  const list = vi.fn(async () => ({ ok: true as const, data: catalog }))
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
      get: () => ok(s),
      update
    },
    models: {
      list,
      freeQuota: () =>
        ok({
          tier: 'under-10' as const,
          source: 'auto' as const,
          limit: 50,
          used: 8,
          remaining: 42
        })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { update, list }
}

afterEach(cleanup)

describe('Models', () => {
  it('flags favorites that left the catalog and lets the user remove them', async () => {
    const { update } = setup('/models', {
      ...onboardedSettings,
      'models.favorites': ['a/b', 'gone/model'],
      'translation.defaultModel': 'gone/model'
    })
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText('gone/model')).toBeTruthy()
    await userEvent.click(within(alert).getByRole('button', { name: 'Remove' }))
    // The removed one was the default: the next favorite takes over.
    expect(update).toHaveBeenCalledWith({
      'models.favorites': ['a/b'],
      'translation.defaultModel': 'a/b'
    })
  })

  it('truncates a long missing favorite inside the alert instead of widening the page', async () => {
    const longId = 'obsolete-provider/discontinued-ultra-long-model-identifier-v99-preview:free'
    setup('/models', {
      ...onboardedSettings,
      'models.favorites': ['a/b', longId],
      'translation.defaultModel': 'a/b'
    })
    const alert = await screen.findByRole('alert')
    const code = within(alert).getByText(longId)
    expect(code.className).toContain('truncate')
    expect(code.className).toContain('min-w-0')
    expect(code.getAttribute('title')).toBe(longId)
    // Every ancestor between the ID and the page column must be allowed to shrink below its content.
    expect(code.closest('li')?.className).toContain('min-w-0')
    expect(code.closest('ul')?.className).toContain('grid-cols-[minmax(0,1fr)]')
    expect(alert.className).toContain('min-w-0')
    expect(alert.className).toContain('grid-cols-[minmax(0,1fr)]')
    expect(alert.parentElement?.className).toContain('grid-cols-[minmax(0,1fr)]')
  })

  it('refresh bypasses the cache', async () => {
    const { list } = setup('/models', onboardedSettings)
    await screen.findByText('Model AB')
    await userEvent.click(screen.getByRole('button', { name: 'Refresh list' }))
    expect(list).toHaveBeenLastCalledWith(true)
  })

  it('shows the free-request quota only to someone who uses a free model', async () => {
    setup('/models', {
      ...onboardedSettings,
      'models.favorites': ['a/b', 'c/d:free'],
      'translation.defaultModel': 'a/b'
    })
    expect(await screen.findByText('42 of 50 free-model requests left today')).toBeTruthy()
    cleanup()
    setup('/models', { ...onboardedSettings, 'models.favorites': ['a/b'] })
    await screen.findByText('Model AB')
    expect(screen.queryByText(/free-model requests left today/)).toBeNull()
  })
})

describe('Models: recommended and cost per episode', () => {
  it('lists the recommended models first, with the cost per episode and no JSON or context chips', async () => {
    setup('/models', onboardedSettings)
    expect(await screen.findByText('Recommended for subtitles')).toBeTruthy()
    expect(screen.getByText('≈ $0.02 per 40-min episode')).toBeTruthy()
    // Only recommended models in this view; the others wait behind "See all models".
    expect(screen.queryByText('Model CD')).toBeNull()
    expect(screen.queryByText('Reliable JSON')).toBeNull()
    expect(screen.queryByText(/k context/)).toBeNull()
    expect(screen.queryByRole('slider', { name: 'Maximum price' })).toBeNull()
  })

  it('opens the per-1M token price popover on click without toggling the favorite', async () => {
    const { update } = setup('/models', {
      ...onboardedSettings,
      'models.favorites': ['a/b', 'c/d:free']
    })
    const costBtn = await screen.findByRole('button', { name: '≈ $0.02 per 40-min episode' })
    await userEvent.click(costBtn)
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog').textContent).toContain('$1 in · $2 out per 1M tokens')
  })

  it('"See all models" opens the catalog with the filters collapsed', async () => {
    setup('/models', onboardedSettings)
    await userEvent.click(await screen.findByRole('button', { name: 'See all models' }))
    expect(screen.getByText('Model CD')).toBeTruthy()
    expect(screen.queryByRole('slider', { name: 'Maximum price' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByRole('slider', { name: 'Maximum price' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Back to recommended' }))
    expect(screen.queryByText('Model CD')).toBeNull()
  })
})

describe('Models: guard and price range', () => {
  it('the last favorite cannot be removed here (the app needs a model)', async () => {
    const { update } = setup('/models', onboardedSettings)
    await userEvent.click(await screen.findByText('Model AB'))
    expect(update).not.toHaveBeenCalled()
    expect(await screen.findByText(/Keep at least one favorite model/)).toBeTruthy()
  })

  it('the price range hides models outside it (input and output)', async () => {
    setup('/models', onboardedSettings)
    await userEvent.click(await screen.findByRole('button', { name: 'See all models' }))
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(await screen.findByText('Model AB')).toBeTruthy()
    const max = screen.getByRole('slider', { name: 'Maximum price' })
    max.focus()
    // Fixed stops …, 1, 3, 5, 10+ → down to $1: Model AB ($1 in, $2 out) leaves.
    expect(screen.getByText('$0 – $10+')).toBeTruthy()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}')
    expect(screen.queryByText('Model AB')).toBeNull()
    expect(screen.getByText('$0 – $1')).toBeTruthy()
  })

  it('uses responsive filter selects, dvh list height, and wrappable default actions', async () => {
    const { update } = setup('/models', {
      ...onboardedSettings,
      'models.favorites': ['a/b', 'c/d:free'],
      'translation.defaultModel': 'a/b'
    })
    await userEvent.click(await screen.findByRole('button', { name: 'See all models' }))
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))

    const sortTrigger = screen.getByRole('combobox', { name: 'Sort' })
    const familyTrigger = screen.getByRole('combobox', { name: 'Provider' })
    expect(sortTrigger.className).toContain('w-full')
    expect(sortTrigger.className).toContain('sm:w-48')
    expect(familyTrigger.className).toContain('w-full')
    expect(familyTrigger.className).toContain('sm:w-48')

    const list = screen.getByRole('listbox')
    expect(list.className).toContain('max-h-[min(24rem,50dvh)]')

    const makeDefaultBtn = screen.getByRole('button', { name: 'Make default' })
    expect(makeDefaultBtn.closest('[cmdk-item]')?.className).toContain('flex-wrap')
    await userEvent.click(makeDefaultBtn)
    expect(update).toHaveBeenCalledWith({
      'models.favorites': ['a/b', 'c/d:free'],
      'translation.defaultModel': 'c/d:free'
    })
  })
})

describe('Languages', () => {
  it('adding a language keeps the default', async () => {
    const { update } = setup('/languages', onboardedSettings)
    // The old route lands on Settings → Translation: "Translate into" is the second list.
    await userEvent.click((await screen.findAllByRole('combobox', { name: 'Add language' }))[1])
    await userEvent.click(await screen.findByRole('option', { name: /^Spanish\s*es$/ }))
    expect(update).toHaveBeenCalledWith({
      'translation.targetLangs': ['pt-BR', 'es'],
      'translation.defaultTargetLang': 'pt-BR'
    })
  })
})
