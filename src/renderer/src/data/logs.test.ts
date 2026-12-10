// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LogEntry } from '@shared/ipc-contract'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { MAX_LOG_LINES, appendLogs, matchesLog, useLiveLogs, withLogIds } from './logs'

const line = (msg: string, over: Partial<LogEntry> = {}): LogEntry => ({
  time: '2026-11-19T10:00:00.000Z',
  level: 'info',
  scope: 'jobs',
  msg,
  ...over
})

const all = { minLevel: 'debug' as const, scope: null, jobId: null }

afterEach(() => cleanup())

describe('withLogIds / appendLogs', () => {
  it('gives every line a new, increasing id, never reused across calls', () => {
    const a = withLogIds([line('a'), line('b')])
    const b = withLogIds([line('a')])
    const ids = [...a, ...b].map((e) => e.id)
    expect(new Set(ids).size).toBe(3)
    expect(ids).toEqual([...ids].sort((x, y) => x - y))
  })

  it('keeps the newest MAX_LOG_LINES and the same objects for the lines it keeps', () => {
    const full = withLogIds(Array.from({ length: MAX_LOG_LINES }, (_, i) => line(`l${i}`)))
    const added = withLogIds([line('new')])
    const next = appendLogs(full, added)
    expect(next).toHaveLength(MAX_LOG_LINES)
    expect(next[0]).toBe(full[1])
    expect(next.at(-2)).toBe(full.at(-1))
    expect(next.at(-1)).toBe(added[0])
  })

  it('returns the same array when nothing is added', () => {
    const prev = withLogIds([line('a')])
    expect(appendLogs(prev, [])).toBe(prev)
  })
})

describe('matchesLog', () => {
  const e = line('mkvmerge exited 2', { level: 'error', scope: 'sidecar' })

  it('matches the text in message, level and area, ignoring case and spaces around it', () => {
    expect(matchesLog(e, { ...all, query: 'MKVMERGE' })).toBe(true)
    expect(matchesLog(e, { ...all, query: ' error ' })).toBe(true)
    expect(matchesLog(e, { ...all, query: 'sidec' })).toBe(true)
    expect(matchesLog(e, { ...all, query: 'ffmpeg' })).toBe(false)
  })

  it('an empty search matches everything; the other filters still apply', () => {
    expect(matchesLog(e, { ...all, query: '   ' })).toBe(true)
    expect(matchesLog(e, { ...all, query: 'mkv', scope: 'llm' })).toBe(false)
    expect(
      matchesLog(line('x', { level: 'debug' }), { ...all, minLevel: 'info', query: 'x' })
    ).toBe(false)
  })
})

describe('useLiveLogs', () => {
  it('keeps the id and identity of every line when live lines arrive', async () => {
    const fake = installFakeApi({
      logs: {
        tail: () => ok({ entries: [line('a'), line('b')], complete: null }),
        watch: vi.fn(async (on: boolean) => ({ ok: true as const, data: { watching: on } }))
      }
    })
    const { result } = renderHook(() => useLiveLogs(true))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const before = result.current.entries
    expect(before.map((e) => e.msg)).toEqual(['a', 'b'])

    act(() => fake.emit('logs:entry', [line('c')]))
    const after = result.current.entries
    expect(after.map((e) => e.msg)).toEqual(['a', 'b', 'c'])
    expect(after[0]).toBe(before[0])
    expect(after[1]).toBe(before[1])
    expect(new Set(after.map((e) => e.id)).size).toBe(3)
  })

  it('drops the oldest lines past MAX_LOG_LINES without touching the others', async () => {
    const tail = Array.from({ length: MAX_LOG_LINES }, (_, i) => line(`l${i}`))
    const fake = installFakeApi({
      logs: {
        tail: () => ok({ entries: tail, complete: null }),
        watch: vi.fn(async (on: boolean) => ({ ok: true as const, data: { watching: on } }))
      }
    })
    const { result } = renderHook(() => useLiveLogs(true))
    await waitFor(() => expect(result.current.loading).toBe(false))
    const before = result.current.entries

    act(() => fake.emit('logs:entry', [line('new')]))
    const after = result.current.entries
    expect(after).toHaveLength(MAX_LOG_LINES)
    expect(after[0]).toBe(before[1])
    expect(after.at(-1)?.msg).toBe('new')
  })
})
