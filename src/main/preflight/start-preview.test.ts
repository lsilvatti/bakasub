import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { JobCreateRequest } from '../../shared/ipc-contract'
import type { JobSpec } from '../jobs/job-spec'
import type { PreflightOutput } from './preflighter'
import { StartPreviewService } from './start-preview'

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello there.\n'
let dir: string
let srt: string
beforeAll(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-preview-')))
  srt = join(dir, 'ep01.en.srt')
  writeFileSync(srt, SRT)
})

const preset = {
  id: 'p',
  name: 'P',
  mediaType: 'anime',
  model: 'a/b',
  glossary: [],
  temperature: 0.3,
  prompt: ''
}
const translate = (): JobSpec =>
  ({
    kind: 'translate',
    source: srt,
    sourceSize: SRT.length,
    outputDir: dir,
    preset,
    targetLang: 'pt-BR',
    confirmBeforeTranslate: true,
    memory: 'use'
  }) as JobSpec
const request = { kind: 'translate', source: '/x.srt' } as JobCreateRequest

function preview(
  spec: JobSpec | Error,
  high: number
): { sut: StartPreviewService; run: ReturnType<typeof vi.fn> } {
  const run = vi.fn(
    async () =>
      ({
        estimate: { cost: { low: high, high }, lines: { toTranslate: high === 0 ? 0 : 5 } }
      }) as unknown as PreflightOutput
  )
  const sut = new StartPreviewService({
    resolve: async () => {
      if (spec instanceof Error) throw spec
      return spec
    },
    preflight: { run, autoConfirmBelowUsd: async () => 0 }
  })
  return { sut, run }
}

describe('StartPreview', () => {
  it('a subtitle file fully in the cache does not stop at the review', async () => {
    const { sut, run } = preview(translate(), 0)
    expect(await sut.preview(request)).toEqual({ needsReview: false, toTranslate: 0 })
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ targetLang: 'pt-BR', memory: 'use' }),
      undefined
    )
  })

  it('a paid translation stops at the review', async () => {
    expect(await preview(translate(), 0.3).sut.preview(request)).toEqual({
      needsReview: true,
      toTranslate: 5
    })
  })

  it('an embedded video track is unknown before extraction', async () => {
    const { sut, run } = preview({ ...translate(), kind: 'pipeline', trackId: 2 } as JobSpec, 0)
    expect(await sut.preview(request)).toEqual({ needsReview: null })
    expect(run).not.toHaveBeenCalled()
  })

  it('a failure answers unknown instead of throwing', async () => {
    expect(await preview(new Error('gone'), 0).sut.preview(request)).toEqual({ needsReview: null })
  })
})
