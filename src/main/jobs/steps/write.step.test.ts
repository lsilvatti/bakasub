import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { StepContext } from '../step-context'
import { writeStep } from './write.step'

function makeCtx(dir: string, src: string, tmp: string, signal: AbortSignal): StepContext {
  return {
    spec: { kind: 'translate', source: src, outputDir: dir, targetLang: 'pt-BR' },
    artifacts: { translate: { file: { path: tmp, format: 'srt' } } },
    signal
  } as unknown as StepContext
}

describe('writeStep', () => {
  it('two concurrent writes to the same subtitle neither corrupt output nor leave .partial files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'write-step-'))
    const src = join(dir, 'ep.mkv')
    writeFileSync(src, 'video')
    const t1 = join(dir, 't1.srt')
    const t2 = join(dir, 't2.srt')
    writeFileSync(t1, 'A'.repeat(200_000))
    writeFileSync(t2, 'B'.repeat(200_000))
    const ac = new AbortController()
    const c1 = makeCtx(dir, src, t1, ac.signal)
    const c2 = makeCtx(dir, src, t2, ac.signal)
    await Promise.all([writeStep(c1), writeStep(c2)])
    const out = (c1.artifacts.write as { outputs: string[] }).outputs[0]
    expect(out).toBe((c2.artifacts.write as { outputs: string[] }).outputs[0])
    const text = readFileSync(out, 'utf8')
    expect(text === 'A'.repeat(200_000) || text === 'B'.repeat(200_000)).toBe(true)
    expect(readdirSync(dir).filter((f) => f.includes('partial'))).toEqual([])
  })
})
