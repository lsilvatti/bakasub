import { describe, expect, it } from 'vitest'
import { TEST_PRESET } from './test-presets'
import { buildPresetFile, parsePresetFile } from './preset-file'

describe('buildPresetFile', () => {
  it('produces versioned format without IDs or local metadata', () => {
    const f = buildPresetFile([TEST_PRESET], new Date(0))
    expect(f).toEqual({
      format: 'bakasub-presets',
      version: 1,
      exportedAt: '1970-01-01T00:00:00.000Z',
      presets: [
        {
          name: 'P',
          mediaType: 'anime',
          temperature: 0.3,
          prompt: 'Keep honorifics.',
          glossary: [{ source: 'senpai', rule: 'keep' }]
        }
      ]
    })
  })
})

describe('parsePresetFile', () => {
  const file = (presets: unknown[], over: Record<string, unknown> = {}): string =>
    JSON.stringify({ format: 'bakasub-presets', version: 1, exportedAt: 'x', presets, ...over })
  const good = buildPresetFile([TEST_PRESET], new Date(0)).presets[0]

  it('round-trips', () => {
    const r = parsePresetFile(JSON.stringify(buildPresetFile([TEST_PRESET], new Date(0))))
    expect(r).toEqual({ valid: [{ index: 0, data: { ...good } }], invalid: [] })
  })

  it('reports invalid entries while keeping valid ones and ignoring extra fields', () => {
    const r = parsePresetFile(
      file([{ ...good, id: 'x', builtin: true }, { ...good, temperature: 9 }, { name: 'só nome' }])
    )
    expect(r.valid.map((v) => v.index)).toEqual([0])
    expect(r.valid[0].data).not.toHaveProperty('id')
    expect(r.invalid.map((i) => i.index)).toEqual([1, 2])
    expect(r.invalid[1].name).toBe('só nome')
  })

  it('ignores legacy fields (model/targetLang)', () => {
    const r = parsePresetFile(file([{ ...good, model: 'a/b', targetLang: 'pt-br' }]))
    expect(r.valid[0].data).not.toHaveProperty('model')
    expect(r.valid[0].data).not.toHaveProperty('targetLang')
  })

  it('accepts free-form mediaType (1..40 chars)', () => {
    const r = parsePresetFile(
      file([
        { ...good, mediaType: 'Sitcom' },
        { ...good, name: 'x', mediaType: '' }
      ])
    )
    expect(r.valid.map((v) => v.data.mediaType)).toEqual(['Sitcom'])
    expect(r.invalid.map((i) => i.index)).toEqual([1])
  })

  it.each([
    ['not JSON', '{oops'],
    ['wrong format', JSON.stringify({ format: 'other', version: 1, presets: [] })],
    ['future version', JSON.stringify({ format: 'bakasub-presets', version: 2, presets: [] })],
    ['missing presets', JSON.stringify({ format: 'bakasub-presets', version: 1 })],
    [
      'too many presets',
      JSON.stringify({ format: 'bakasub-presets', version: 1, presets: Array(501).fill({}) })
    ]
  ])('%s => INVALID_PRESET_FILE', (_l, text) => {
    expect(() => parsePresetFile(text)).toThrow(
      expect.objectContaining({ code: 'INVALID_PRESET_FILE' })
    )
  })
})
