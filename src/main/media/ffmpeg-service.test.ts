import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AppError } from '../errors'
import type { RunOptions, RunResult } from '../sidecars/process-runner'
import { Ffmpeg } from './ffmpeg-service'

function fakeRunner(script: (opts: RunOptions) => RunResult | Promise<RunResult>): {
  calls: { cmd: string; args: string[]; opts: RunOptions }[]
  run: (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>
} {
  const calls: { cmd: string; args: string[]; opts: RunOptions }[] = []
  return {
    calls,
    run: vi.fn(async (cmd: string, args: string[], opts: RunOptions = {}) => {
      calls.push({ cmd, args, opts })
      return script(opts)
    })
  }
}
const ok = (): RunResult => ({ code: 0, stdout: '', stderr: '' })
const tools = {
  resolve: async (name: string) => ({ path: `/bin/${name}`, env: { X: '1' } })
}
const missing = {
  resolve: async (): Promise<never> => {
    throw new AppError('SIDECAR_MISSING', 'ffmpeg')
  }
}

describe('Ffmpeg', () => {
  it('extracts every track to SRT in one pass, selected by MP4 track ID', async () => {
    const r = fakeRunner(ok)
    const signal = new AbortController().signal
    await new Ffmpeg(r, tools).extractSubtitles(
      '/v/ep.mp4',
      [
        { streamId: 3, output: '/w/track-2.srt' },
        { streamId: 4, output: '/w/track-3.srt' }
      ],
      { signal }
    )
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0].cmd).toBe('/bin/ffmpeg')
    expect(r.calls[0].args).toEqual([
      '-hide_banner',
      '-nostdin',
      '-v',
      'error',
      '-y',
      // The source timeline, which is the one the MKV made from this file keeps.
      '-copyts',
      '-f',
      'mov',
      '-i',
      '/v/ep.mp4',
      ...['-map', '0:i:3', '-c:s', 'srt', '-f', 'srt', '/w/track-2.srt'],
      ...['-map', '0:i:4', '-c:s', 'srt', '-f', 'srt', '/w/track-3.srt']
    ])
    // The signal reaches the runner, which kills the process when the job is cancelled.
    expect(r.calls[0].opts).toMatchObject({ env: { X: '1' }, signal })
  })

  it('rewrites each output without the default font of the MP4 track', async () => {
    const output = join(mkdtempSync(join(tmpdir(), 'bakasub-ffmpeg-')), 'track-2.srt')
    const r = fakeRunner(() => {
      writeFileSync(
        output,
        '1\n00:00:01,000 --> 00:00:02,000\n<font face="Serif" size="18"><i>Hi</i></font>\n'
      )
      return ok()
    })
    await new Ffmpeg(r, tools).extractSubtitles('/v/ep.mp4', [{ streamId: 3, output }])
    expect(readFileSync(output, 'utf8')).toBe('1\n00:00:01,000 --> 00:00:02,000\n<i>Hi</i>\n')
  })

  it('a non-zero exit fails with the first line ffmpeg printed', async () => {
    const r = fakeRunner(() => ({
      code: 183,
      stdout: '',
      stderr: '[in#0] moov atom not found\nError opening input'
    }))
    await expect(
      new Ffmpeg(r, tools).extractSubtitles('/v/x.mp4', [{ streamId: 3, output: '/w/a.srt' }])
    ).rejects.toMatchObject({
      code: 'MEDIA_TOOL_FAILED',
      message: 'ffmpeg: [in#0] moov atom not found'
    })
  })

  it('without ffmpeg: FFMPEG_MISSING, both when checking and when extracting', async () => {
    const r = fakeRunner(ok)
    const ffmpeg = new Ffmpeg(r, missing)
    await expect(ffmpeg.ensureAvailable()).rejects.toMatchObject({ code: 'FFMPEG_MISSING' })
    await expect(
      ffmpeg.extractSubtitles('/v/x.mp4', [{ streamId: 3, output: '/w/a.srt' }])
    ).rejects.toMatchObject({ code: 'FFMPEG_MISSING' })
    expect(r.calls).toHaveLength(0)
  })

  it('ensureAvailable passes when ffmpeg resolves', async () => {
    await expect(new Ffmpeg(fakeRunner(ok), tools).ensureAvailable()).resolves.toBeUndefined()
  })
})
