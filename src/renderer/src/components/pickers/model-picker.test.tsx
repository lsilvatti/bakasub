// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelList, ModelSummary } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const model = (i: number): ModelSummary => ({
  id: `family${i % 7}/model-${i}`,
  name: `Model ${i}`,
  contextLength: 100_000,
  maxCompletionTokens: null,
  isModerated: false,
  pricing: { prompt: 1e-6, completion: 2e-6 },
  structuredOutputs: true,
  responseFormat: true,
  episodeCost: 0.02
})

const catalog: ModelList = {
  fetchedAt: '2026-11-19T00:00:00.000Z',
  offline: false,
  recommended: ['family0/model-0'],
  models: Array.from({ length: 320 }, (_, i) => model(i))
}

function setup(): void {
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
      get: () => ok(onboardedSettings),
      update: () => ok(onboardedSettings)
    },
    models: {
      list: () => ok(catalog),
      freeQuota: () =>
        ok({
          tier: 'under-10' as const,
          source: 'auto' as const,
          limit: 50,
          used: 0,
          remaining: 50
        })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/models'] })
  })
  render(<App queryClient={queryClient} router={router} />)
}

afterEach(cleanup)

describe('ModelPicker catalog', () => {
  it('mounts one page of the full catalog and searches all of it', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByRole('button', { name: 'See all models' }))
    // 320 models listed, only the first page mounted.
    expect(screen.getAllByRole('option')).toHaveLength(60)
    expect(screen.getByText(/320 of 320/)).toBeTruthy()

    // A model far past the first page is found by the search (debounced).
    await user.type(screen.getByPlaceholderText('Search models'), 'model-311')
    expect(await screen.findByText(/^1 of 320/)).toBeTruthy()
    expect(screen.getAllByRole('option')).toHaveLength(1)
    expect(screen.getByText('family3/model-311')).toBeTruthy()

    await user.clear(screen.getByPlaceholderText('Search models'))
    await user.type(screen.getByPlaceholderText('Search models'), 'nothing like this')
    expect(await screen.findByText('No model matches.')).toBeTruthy()
  })

  it('mounts the next page when scrolled near the end', async () => {
    const user = userEvent.setup()
    setup()
    await user.click(await screen.findByRole('button', { name: 'See all models' }))
    const list = screen.getByRole('listbox')
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 3000 },
      clientHeight: { configurable: true, value: 400 },
      scrollTop: { configurable: true, writable: true, value: 0 }
    })
    fireEvent.scroll(list)
    expect(screen.getAllByRole('option')).toHaveLength(60)
    list.scrollTop = 2500
    fireEvent.scroll(list)
    expect(screen.getAllByRole('option')).toHaveLength(120)
  })
})
