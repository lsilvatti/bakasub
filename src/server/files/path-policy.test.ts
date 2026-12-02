import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertAllowedPaths } from './path-policy'
import { VolumeRoots } from './volume-roots'

describe('assertAllowedPaths', () => {
  let base: string
  let media: string
  let outside: string
  let roots: VolumeRoots

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'bakasub-path-policy-'))
    media = join(base, 'media')
    outside = join(base, 'outside')
    mkdirSync(join(media, 'Show'), { recursive: true })
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(media, 'Show', 'ep01.mkv'), 'x')
    writeFileSync(join(media, 'Show', 'ep01.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhi\n')
    writeFileSync(join(outside, 'secret.mkv'), 'x')
    writeFileSync(join(outside, 'secret.srt'), 'x')
    symlinkSync(join(outside, 'secret.mkv'), join(media, 'escape.mkv'))
    symlinkSync(outside, join(media, 'escape-dir'))
    roots = (await VolumeRoots.open([media])).roots
  })

  afterAll(() => rmSync(base, { recursive: true, force: true }))

  const reject = (
    channel: Parameters<typeof assertAllowedPaths>[0],
    payload: unknown
  ): Promise<void> =>
    expect(assertAllowedPaths(channel, payload, roots)).rejects.toMatchObject({
      code: 'INVALID_PATH',
      message: 'outside-roots'
    })

  it('allows paths inside the configured roots and refuses outside paths and symlinks on every channel', async () => {
    const okMkv = join(media, 'Show', 'ep01.mkv')
    const okSrt = join(media, 'Show', 'ep01.srt')
    const okDir = join(media, 'Show')
    const outMkv = join(outside, 'secret.mkv')
    const outSrt = join(outside, 'secret.srt')
    const symMkv = join(media, 'escape.mkv')
    const symDir = join(media, 'escape-dir')

    // media:probe
    await expect(assertAllowedPaths('media:probe', { path: okMkv }, roots)).resolves.toBeUndefined()
    await reject('media:probe', { path: outMkv })
    await reject('media:probe', { path: symMkv })
    await reject('media:probe', { path: join(media, '..', 'outside', 'secret.mkv') })

    // files:inspect
    await expect(
      assertAllowedPaths('files:inspect', { path: okSrt }, roots)
    ).resolves.toBeUndefined()
    await reject('files:inspect', { path: outSrt })
    await reject('files:inspect', { path: symMkv })

    // subtitles:search
    await expect(
      assertAllowedPaths('subtitles:search', { videoPath: okMkv, languages: [] }, roots)
    ).resolves.toBeUndefined()
    await reject('subtitles:search', { videoPath: outMkv, languages: [] })

    // jobs:create and jobs:start-preview
    for (const ch of ['jobs:create', 'jobs:start-preview'] as const) {
      await expect(
        assertAllowedPaths(
          ch,
          { kind: 'extract', source: okMkv, outputDir: okDir, trackIds: [0] },
          roots
        )
      ).resolves.toBeUndefined()
      await reject(ch, { kind: 'extract', source: outMkv, trackIds: [0] })
      await reject(ch, { kind: 'extract', source: symMkv, trackIds: [0] })
      await reject(ch, { kind: 'extract', source: okMkv, outputDir: outside, trackIds: [0] })
      await reject(ch, { kind: 'extract', source: okMkv, outputDir: symDir, trackIds: [0] })
      await reject(ch, {
        kind: 'pipeline',
        source: okMkv,
        subtitle: { path: outSrt }
      })
      await reject(ch, {
        kind: 'mux',
        source: okMkv,
        subtitles: [{ path: outSrt, language: 'en' }]
      })
    }

    // batches:plan
    await expect(
      assertAllowedPaths(
        'batches:plan',
        { kind: 'extract', source: { type: 'folder', path: okDir } },
        roots
      )
    ).resolves.toBeUndefined()
    await reject('batches:plan', { kind: 'extract', source: { type: 'folder', path: outside } })
    await reject('batches:plan', { kind: 'extract', source: { type: 'folder', path: symDir } })
    await reject('batches:plan', {
      kind: 'extract',
      source: { type: 'files', paths: [okMkv, outMkv] }
    })
    await reject('batches:plan', { kind: 'extract', source: { type: 'files', paths: [symMkv] } })

    // batches:create
    await expect(
      assertAllowedPaths(
        'batches:create',
        { kind: 'extract', root: okDir, outputDir: okDir, items: [{ path: okMkv }] },
        roots
      )
    ).resolves.toBeUndefined()
    await reject('batches:create', { kind: 'extract', root: outside, items: [{ path: okMkv }] })
    await reject('batches:create', {
      kind: 'extract',
      root: okDir,
      outputDir: symDir,
      items: [{ path: okMkv }]
    })
    await reject('batches:create', { kind: 'extract', root: okDir, items: [{ path: outMkv }] })
    await reject('batches:create', {
      kind: 'mux',
      root: okDir,
      items: [{ video: okMkv, subtitles: [{ path: outSrt, language: 'en' }] }]
    })
  })

  it('refuses non-existent paths outside the roots with outside-roots', async () => {
    await reject('media:probe', { path: join(outside, 'does-not-exist.mkv') })
  })
})
