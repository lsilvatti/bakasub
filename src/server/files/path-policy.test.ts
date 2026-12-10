import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertAllowedPaths } from './path-policy'
import { SubtitleCacheRoot } from './subtitle-cache-root'
import { VolumeRoots } from './volume-roots'

type Channel = Parameters<typeof assertAllowedPaths>[0]
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nhi\n'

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
    // Loose subtitle of a `pipeline` item: inside the roots, like the video.
    await expect(
      assertAllowedPaths(
        'batches:create',
        { kind: 'pipeline', root: okDir, items: [{ path: okMkv, subtitle: { path: okSrt } }] },
        roots
      )
    ).resolves.toBeUndefined()
    await reject('batches:create', {
      kind: 'pipeline',
      root: okDir,
      items: [{ path: okMkv, subtitle: { path: outSrt } }]
    })
  })

  it('refuses non-existent paths outside the roots with outside-roots', async () => {
    await reject('media:probe', { path: join(outside, 'does-not-exist.mkv') })
  })
})

describe('assertAllowedPaths with the OpenSubtitles cache', () => {
  let base: string
  let media: string
  let data: string
  let cacheDir: string
  let roots: VolumeRoots
  let cache: SubtitleCacheRoot
  let video: string
  let mediaDir: string
  let downloaded: string

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'bakasub-path-policy-cache-'))
    media = join(base, 'media')
    data = join(base, 'data')
    cacheDir = join(data, 'cache', 'opensubtitles')
    mediaDir = join(media, 'Show')
    mkdirSync(mediaDir, { recursive: true })
    mkdirSync(join(cacheDir, 'nested'), { recursive: true })
    mkdirSync(join(cacheDir, 'folder.srt'))
    video = join(mediaDir, 'ep01.mkv')
    writeFileSync(video, 'x')
    downloaded = join(cacheDir, '123.srt')
    writeFileSync(downloaded, SRT)
    writeFileSync(join(cacheDir, '124.ass'), '[Script Info]\n')
    writeFileSync(join(cacheDir, '125.srt.partial'), SRT)
    writeFileSync(join(cacheDir, 'clip.mkv'), 'x')
    writeFileSync(join(cacheDir, 'notes.txt'), 'x')
    writeFileSync(join(cacheDir, 'nested', '126.srt'), SRT)
    writeFileSync(join(data, 'cache', 'sibling.srt'), SRT)
    writeFileSync(join(data, 'bakasub.db'), 'x')
    writeFileSync(join(data, 'secret.srt'), SRT)
    symlinkSync(join(data, 'secret.srt'), join(cacheDir, 'escape.srt'))
    symlinkSync(join(cacheDir, 'notes.txt'), join(cacheDir, 'renamed.srt'))
    symlinkSync(data, join(cacheDir, 'escape-dir'))
    roots = (await VolumeRoots.open([media])).roots
    cache = new SubtitleCacheRoot(cacheDir)
  })

  afterAll(() => rmSync(base, { recursive: true, force: true }))

  const allow = (channel: Channel, payload: unknown): Promise<void> =>
    expect(assertAllowedPaths(channel, payload, roots, cache)).resolves.toBeUndefined()
  const reject = (channel: Channel, payload: unknown, message = 'outside-roots'): Promise<void> =>
    expect(assertAllowedPaths(channel, payload, roots, cache)).rejects.toMatchObject({
      code: 'INVALID_PATH',
      message
    })

  it('accepts a downloaded subtitle as the subtitle input of jobs and files:inspect', async () => {
    for (const ch of ['jobs:create', 'jobs:start-preview'] as const) {
      await allow(ch, { kind: 'pipeline', source: video, subtitle: { path: downloaded } })
      await allow(ch, {
        kind: 'mux',
        source: video,
        subtitles: [{ path: join(cacheDir, '124.ass'), language: 'en' }]
      })
    }
    await allow('files:inspect', { path: downloaded })
  })

  it('never accepts the cache as a video source, an output folder or a non-subtitle input', async () => {
    for (const ch of ['jobs:create', 'jobs:start-preview'] as const) {
      // The output goes next to the source: a source in the cache would write under /data.
      await reject(ch, { kind: 'translate', source: downloaded })
      await reject(ch, { kind: 'pipeline', source: downloaded, subtitle: { path: downloaded } })
      await reject(ch, { kind: 'extract', source: join(cacheDir, 'clip.mkv'), trackIds: [0] })
      await reject(ch, { kind: 'extract', source: video, outputDir: cacheDir, trackIds: [0] })
    }
    await reject('media:probe', { path: join(cacheDir, 'clip.mkv') })
    await reject('media:probe', { path: downloaded })
    await reject('subtitles:search', { videoPath: join(cacheDir, 'clip.mkv'), languages: [] })
    await reject('batches:plan', { kind: 'translate', source: { type: 'folder', path: cacheDir } })
    await reject('batches:plan', {
      kind: 'translate',
      source: { type: 'files', paths: [downloaded] }
    })
    await reject('batches:create', {
      kind: 'translate',
      root: mediaDir,
      items: [{ path: downloaded }]
    })
    await reject('batches:create', {
      kind: 'mux',
      root: mediaDir,
      items: [{ video, subtitles: [{ path: downloaded, language: 'en' }] }]
    })
  })

  it('refuses the rest of /data, traversal, symlink escapes and non-subtitle files', async () => {
    const sub = (path: string): unknown => ({ kind: 'pipeline', source: video, subtitle: { path } })
    for (const path of [
      join(data, 'bakasub.db'),
      join(data, 'secret.srt'),
      join(data, 'cache', 'sibling.srt'),
      join(cacheDir, '..', 'sibling.srt'),
      join(cacheDir, '..', '..', 'secret.srt'),
      join(cacheDir, 'nested', '126.srt'),
      join(cacheDir, 'escape-dir', 'secret.srt'),
      join(cacheDir, 'escape.srt'),
      join(cacheDir, 'renamed.srt'),
      join(cacheDir, 'notes.txt'),
      join(cacheDir, 'clip.mkv'),
      join(cacheDir, '125.srt.partial'),
      join(cacheDir, 'folder.srt'),
      cacheDir,
      // Missing: the same answer as any path outside the roots, so no existence oracle.
      join(cacheDir, '999.srt')
    ]) {
      await reject('jobs:create', sub(path))
      await reject('files:inspect', { path })
    }
    await reject('jobs:create', sub('opensubtitles/123.srt'), 'relative')
  })

  it('keeps the cache closed when the server passes no cache root', async () => {
    await expect(
      assertAllowedPaths('files:inspect', { path: downloaded }, roots)
    ).rejects.toMatchObject({ code: 'INVALID_PATH', message: 'outside-roots' })
  })

  it('refuses everything while the cache folder does not exist yet', async () => {
    const missing = new SubtitleCacheRoot(join(base, 'no-cache', 'opensubtitles'))
    await expect(missing.resolve(downloaded)).resolves.toBeNull()
  })

  it('resolves to the real path of the downloaded file', async () => {
    await expect(cache.resolve(downloaded)).resolves.toBe(realpathSync(downloaded))
  })
})
