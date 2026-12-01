import { describe, expect, it, vi } from 'vitest'
import { revealOutputs } from './reveal-outputs'

describe('revealOutputs', () => {
  it('shows one file per folder', async () => {
    const show = vi.fn()
    const r = await revealOutputs(['/a/x.mkv', '/a/x.srt', '/b/y.srt'], {
      exists: async () => true,
      show
    })
    expect(show.mock.calls.map((c) => c[0])).toEqual(['/a/x.mkv', '/b/y.srt'])
    expect(r.missing).toEqual([])
  })

  it('reports deleted files and falls back to the other output', async () => {
    const show = vi.fn()
    const r = await revealOutputs(['/a/x.mkv', '/a/x.srt'], {
      exists: async (p) => p.endsWith('.srt'),
      show
    })
    expect(show).toHaveBeenCalledWith('/a/x.srt')
    expect(r).toEqual({ revealed: ['/a/x.srt'], missing: ['/a/x.mkv'] })
  })

  it('shows nothing when every output is gone', async () => {
    const show = vi.fn()
    const r = await revealOutputs(['/a/x.mkv'], { exists: async () => false, show })
    expect(show).not.toHaveBeenCalled()
    expect(r.revealed).toEqual([])
    expect(r.missing).toEqual(['/a/x.mkv'])
  })

  it('does nothing without outputs', async () => {
    const show = vi.fn()
    expect(await revealOutputs([], { show })).toEqual({ revealed: [], missing: [] })
  })
})
