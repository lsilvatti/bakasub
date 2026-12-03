import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogEntry } from '../../shared/ipc-contract'
import { runWithJob } from '../../main/logging/job-context'
import { Redactor } from '../../main/logging/redact'
import { NodeLogSink, type NodeLogSinkOptions } from './node-log-sink'

describe('NodeLogSink', () => {
  let dir: string
  let out: string[]
  const make = (o: Partial<NodeLogSinkOptions> = {}): NodeLogSink =>
    new NodeLogSink({
      file: join(dir, 'logs', 'main.log'),
      keep: 3,
      maxBytes: 1024 * 1024,
      level: 'info',
      redactor: new Redactor(),
      emitEntries: () => undefined,
      stdout: (l) => void out.push(l),
      now: () => new Date('2026-12-02T10:00:00.000Z'),
      ...o
    })
  const file = (): string => readFileSync(join(dir, 'logs', 'main.log'), 'utf8')

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bakasub-log-'))
    out = []
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes the same JSON line to stdout and the file, with the job id', () => {
    const sink = make()
    runWithJob('job-1', () => sink.write('warn', 'jobs', ['step failed', new Error('boom')]))
    expect(out).toHaveLength(1)
    expect(file()).toBe(out[0])
    const entry = JSON.parse(out[0]) as LogEntry
    expect(entry).toMatchObject({
      time: '2026-12-02T10:00:00.000Z',
      level: 'warn',
      scope: 'jobs',
      msg: 'step failed',
      jobId: 'job-1'
    })
    expect(entry.detail).toContain('Error: boom')
  })

  it('redacts secrets before any output', () => {
    const redactor = new Redactor()
    redactor.add('my-vault-secret-value')
    make({ redactor }).write('info', 'llm', [
      'key my-vault-secret-value',
      'Bearer sk-or-abcdefghijk'
    ])
    expect(out[0]).not.toContain('my-vault-secret-value')
    expect(out[0]).not.toContain('sk-or-abcdefghijk')
    expect(file()).toBe(out[0])
  })

  it('drops debug until the level allows it', () => {
    const sink = make()
    sink.write('debug', 'app', ['hidden'])
    sink.setLevel('debug')
    sink.write('debug', 'app', ['shown'])
    expect(out.map((l) => (JSON.parse(l) as LogEntry).msg)).toEqual(['shown'])
  })

  it('rotates the file by size, keeping `keep` files', () => {
    const sink = make({ maxBytes: 300 })
    for (let i = 0; i < 12; i++) sink.write('info', 'app', [`line ${i} ${'x'.repeat(60)}`])
    expect(existsSync(join(dir, 'logs', 'main.1.log'))).toBe(true)
    expect(existsSync(join(dir, 'logs', 'main.2.log'))).toBe(true)
    expect(existsSync(join(dir, 'logs', 'main.3.log'))).toBe(false)
    expect(file()).toContain('line 11')
  })

  it('feeds the live log stream only while watched', () => {
    vi.useFakeTimers()
    try {
      const batches: LogEntry[][] = []
      const sink = make({ emitEntries: (b) => void batches.push(b) })
      sink.write('info', 'app', ['before'])
      sink.stream.watch(true)
      sink.write('info', 'app', ['during'])
      vi.advanceTimersByTime(300)
      expect(batches.map((b) => b.map((e) => e.msg))).toEqual([['during']])
    } finally {
      vi.useRealTimers()
    }
  })

  it('never throws when an output fails', () => {
    const sink = make({
      stdout: () => {
        throw new Error('EPIPE')
      }
    })
    expect(() => sink.write('error', 'app', ['still fine'])).not.toThrow()
  })

  it('writes a stdout-only line unredacted, never to the file or the live stream', () => {
    const redactor = new Redactor()
    redactor.add('first-boot-token-value')
    const entries: LogEntry[][] = []
    const sink = make({ redactor, emitEntries: (b) => void entries.push(b) })
    sink.stream.watch(true)
    sink.writeStdoutOnly('info', 'app', 'token: first-boot-token-value')
    expect(out).toHaveLength(1)
    expect((JSON.parse(out[0]) as LogEntry).msg).toBe('token: first-boot-token-value')
    expect(existsSync(join(dir, 'logs', 'main.log')) ? file() : '').toBe('')
    expect(entries).toEqual([])
  })
})
