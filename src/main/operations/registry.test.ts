import { describe, expect, it, vi } from 'vitest'

// The operations must load without Electron: a headless host runs them as they are.
vi.mock('electron', () => {
  throw new Error('operations must not import electron')
})

import { INVOKE_CHANNELS } from '../../shared/ipc-contract'
import { createOperations, OperationRegistry, runOperation, type OperationDependencies } from '.'
import { defineOperation, type OperationContext } from './operation'
import type { FilePicker } from './ports'
import { fakeFilePicker } from './test-utils'

const noopLog = { warn: () => undefined, error: () => undefined }
const noopCtx: OperationContext = { files: fakeFilePicker() as unknown as FilePicker }

const registry = createOperations({ subtitleSources: {} } as unknown as OperationDependencies)

describe('operation registry', () => {
  it('has exactly one operation per invoke channel of the contract', () => {
    const channels = registry.list().map((op) => op.channel)
    expect([...channels].sort()).toEqual([...INVOKE_CHANNELS].sort())
  })

  it('gates integration and library operations with INTEGRATIONS_DISABLED when disabled', async () => {
    const gated = createOperations({
      subtitleSources: {},
      integrationsEnabled: false
    } as unknown as OperationDependencies)

    expect(
      gated
        .list()
        .map((op) => op.channel)
        .sort()
    ).toEqual([...INVOKE_CHANNELS].sort())

    const listRes = await runOperation(gated.get('integrations:list')!, undefined, noopCtx, noopLog)
    expect(listRes).toEqual({
      ok: false,
      error: { code: 'INTEGRATIONS_DISABLED', message: 'Integrations are disabled on desktop' }
    })

    const libraryRes = await runOperation(
      gated.get('library:sonarr-series')!,
      undefined,
      noopCtx,
      noopLog
    )
    expect(libraryRes).toEqual({
      ok: false,
      error: { code: 'INTEGRATIONS_DISABLED', message: 'Integrations are disabled on desktop' }
    })
  })

  it('refuses two operations on the same channel', () => {
    const op = defineOperation('jobs:list', { handle: () => [] })
    expect(() => new OperationRegistry([op, op])).toThrow('duplicate operation: jobs:list')
  })

  it('tells channels it does not know', () => {
    expect(registry.has('jobs:list')).toBe(true)
    expect(registry.has('nope:nope')).toBe(false)
  })
})
