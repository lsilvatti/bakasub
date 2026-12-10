import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { langFromFilename, outputNames, playerNames, resolveOutputPath, uniquePath } from './naming'

describe('langFromFilename', () => {
  it('extracts BCP-47 suffix before the extension', () => {
    expect(langFromFilename('/x/ep01.pt-BR.ass')).toBe('pt-BR')
    expect(langFromFilename('ep01.en.srt')).toBe('en')
    expect(langFromFilename('Show.S01E01.1080p.WEB.ass')).toBeUndefined()
    expect(langFromFilename('ep01.ass')).toBeUndefined()
    expect(langFromFilename('Show.DUAL.ass')).toBeUndefined()
    expect(langFromFilename('Show.web.ass')).toBeUndefined()
  })
})

describe('outputNames', () => {
  it('formats muxed, standalone subtitle, extracted, and partial filenames', () => {
    expect(outputNames.muxed('/v/ep01.mkv')).toBe('/v/ep01.mkv')
    expect(outputNames.muxed('/v/ep01.MKV')).toBe('/v/ep01.MKV')
    expect(outputNames.muxed('/v/ep01.mp4')).toBe(join('/v', 'ep01.mkv'))
    expect(outputNames.subtitle('/v/ep01.en.ass', 'pt-BR')).toBe('ep01.pt-BR.ass')
    expect(outputNames.subtitle('/v/ep01.ass', 'pt-BR', 'srt')).toBe('ep01.pt-BR.srt')
    expect(outputNames.extracted('/v/ep01.mkv', 3, 'en', 'ass')).toBe('ep01.3.en.ass')
    expect(outputNames.extracted('/v/ep01.mkv', 3, undefined, 'srt')).toBe('ep01.3.und.srt')
    expect(outputNames.partial(join('/out', 'ep01.pt-BR.mkv'))).toBe(
      join('/out', '.ep01.pt-BR.bakasub-partial.mkv')
    )
  })
})

describe('uniquePath', () => {
  it('appends (2), (3)… suffix on collision', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bakasub-name-'))
    expect(await uniquePath(dir, 'a.mkv')).toBe(join(dir, 'a.mkv'))
    writeFileSync(join(dir, 'a.mkv'), '')
    writeFileSync(join(dir, 'a (2).mkv'), '')
    expect(await uniquePath(dir, 'a.mkv')).toBe(join(dir, 'a (3).mkv'))
  })
})

describe('playerNames', () => {
  const t = (
    language: string | undefined,
    format = 'ass'
  ): { language?: string; format: string } => ({ language, format })
  it('single track: <base>.<lang>.<ext> without trackId', () => {
    expect(playerNames('/v/ep01.mkv', [t('pt-BR')])).toEqual(['ep01.pt-BR.ass'])
    expect(playerNames('/v/ep01.mkv', [t(undefined, 'srt')])).toEqual(['ep01.und.srt'])
  })
  it('different languages do not get a numeric suffix', () => {
    expect(playerNames('/v/ep01.mkv', [t('en'), t('pt-BR', 'srt')])).toEqual([
      'ep01.en.ass',
      'ep01.pt-BR.srt'
    ])
  })
  it('same language: appends <lang>.<n> in order with unique names', () => {
    const names = playerNames('/v/ep01.mkv', [t('en'), t('pt'), t('en'), t('en')])
    expect(names).toEqual(['ep01.en.1.ass', 'ep01.pt.ass', 'ep01.en.2.ass', 'ep01.en.3.ass'])
    expect(new Set(names).size).toBe(names.length)
  })
  it('strips an existing language suffix from the video filename', () => {
    expect(playerNames('/v/ep01.en.mkv', [t('pt-BR')])).toEqual(['ep01.pt-BR.ass'])
  })
})

describe('resolveOutputPath', () => {
  it('overwrites exact name on collision unless protected as the source', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bakasub-out-'))
    writeFileSync(join(dir, 'a.ass'), '')
    expect(await resolveOutputPath(dir, 'a.ass')).toBe(join(dir, 'a.ass'))
    expect(await resolveOutputPath(dir, 'a.ass', { protect: join(dir, 'a.ass') })).toBe(
      join(dir, 'a (2).ass')
    )
    expect(await resolveOutputPath(dir, 'b.ass')).toBe(join(dir, 'b.ass'))
  })
})
