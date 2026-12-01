// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Batch } from '@shared/ipc-contract'
import { SimpleBatchRun } from './simple-batch-run'

const batch: Batch = {
  id: 'b1',
  name: null,
  kind: 'extract',
  root: null,
  createdAt: '',
  total: 2,
  counts: {},
  state: 'active'
}
vi.mock('@renderer/data/batches', () => ({
  useBatch: () => ({ data: batch }),
  useBatchAction: () => ({ mutate: vi.fn(), isPending: false })
}))
vi.mock('@renderer/data/jobs', () => ({ useJobs: () => ({ data: [] }), isTerminal: () => false }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}))

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('SimpleBatchRun title', () => {
  it('follows the UI language when the batch has no stored name', async () => {
    render(<SimpleBatchRun id="b1" ns="extractBatch" onAnother={() => undefined} />)
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading.textContent).toBe('2 files')
    await act(() => i18n.changeLanguage('pt-BR'))
    expect(heading.textContent).toBe('2 arquivos')
  })
})
