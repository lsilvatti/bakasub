import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { LogEntry, LogTailResult } from '../../shared/ipc-contract'
import { serializeEntry } from '../logging/log-entry'
import { logOperations, type LogAccess } from './logs.operations'
import type { FilePicker } from './ports'
import { fakeFilePicker, invoker } from './test-utils'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bakasub-logops-'))
  file = join(dir, 'main.log')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const entry = (i: number, over: Partial<LogEntry> = {}): LogEntry => ({
  time: new Date(Date.UTC(2026, 10, 19, 10, 0, i)).toISOString(),
  level: 'info',
  scope: 'app',
  msg: `m${i}`,
  ...over
})

function setup(
  keep: number,
  createdAt: Date | null
): { invoke: ReturnType<typeof invoker>['invoke']; save: string } {
  const files = fakeFilePicker()
  const save = join(dir, 'out.log')
  files.saveFile.mockResolvedValue(save)
  const { invoke } = invoker(
    logOperations({
      language: async () => 'en',
      logs: { file: () => file, keep } as unknown as LogAccess,
      opener: { openPath: async () => true },
      jobs: { createdAt: async () => createdAt }
    }),
    { files: files as unknown as FilePicker }
  )
  return { invoke, save }
}

describe('logs:tail with a jobId', () => {
  it('says the files cover the job while nothing was rotated away', async () => {
    writeFileSync(file, [entry(10, { jobId: 'j1' })].map(serializeEntry).join('\n') + '\n')
    const { invoke } = setup(5, new Date(entry(1).time))
    const res = (await invoke('logs:tail', { jobId: 'j1' })) as LogTailResult
    expect(res).toMatchObject({ complete: true })
    expect(res.entries).toHaveLength(1)
  })

  it('says the full logs are gone when the oldest file starts after the job', async () => {
    writeFileSync(file, serializeEntry(entry(50, { jobId: 'j1' })) + '\n')
    writeFileSync(join(dir, 'main.1.log'), serializeEntry(entry(40)) + '\n')
    const { invoke } = setup(2, new Date(entry(5).time))
    expect(((await invoke('logs:tail', { jobId: 'j1' })) as LogTailResult).complete).toBe(false)
  })

  it('is null without a jobId or for an unknown job', async () => {
    writeFileSync(file, serializeEntry(entry(1)) + '\n')
    expect(((await setup(5, null).invoke('logs:tail', {})) as LogTailResult).complete).toBeNull()
    expect(
      ((await setup(5, null).invoke('logs:tail', { jobId: 'zz' })) as LogTailResult).complete
    ).toBeNull()
  })
})

describe('logs:export with a jobId', () => {
  it('writes only that job, redacted', async () => {
    writeFileSync(
      file,
      [
        entry(1, { jobId: 'j1', msg: 'key sk-or-v1-abcdefghijklmnop' }),
        entry(2, { jobId: 'j2', msg: 'other' })
      ]
        .map(serializeEntry)
        .join('\n') + '\n'
    )
    const { invoke, save } = setup(5, null)
    await invoke('logs:export', { jobId: 'j1' })
    const text = readFileSync(save, 'utf8')
    expect(text).toContain('sk-or-***')
    expect(text).not.toContain('other')
    expect(text).not.toContain('abcdefghijklmnop')
  })
})
