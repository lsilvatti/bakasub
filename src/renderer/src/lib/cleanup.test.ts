import { describe, expect, it } from 'vitest'
import { activeCleanup, cleanupSupport, formatOfPath, NO_CLEANUP } from './cleanup'

describe('cleanupSupport', () => {
  it('ASS and SSA are never cleaned', () => {
    expect(cleanupSupport(['srt', 'vtt'])).toBe('full')
    expect(cleanupSupport(['srt', 'ass'])).toBe('partial')
    expect(cleanupSupport(['ass', 'ssa'])).toBe('none')
  })

  it('an unknown format does not lock the options', () => {
    expect(cleanupSupport([])).toBe('full')
    expect(cleanupSupport([undefined])).toBe('full')
  })
})

describe('formatOfPath', () => {
  it('is the extension, whatever its case', () => {
    expect(formatOfPath('C:\\v\\Ep.01.ASS')).toBe('ass')
    expect(formatOfPath('/a/noext')).toBeUndefined()
  })
})

describe('activeCleanup', () => {
  const on = { ...NO_CLEANUP, removeTags: true }

  it('everything off at first, keeping lyrics once the hearing-impaired removal is on', () => {
    expect(NO_CLEANUP).toEqual({
      hearingImpaired: false,
      keepLyrics: true,
      removeTags: false,
      removeEmoji: false
    })
  })

  it('is absent when nothing would be cleaned', () => {
    expect(activeCleanup(NO_CLEANUP, 'full')).toBeUndefined()
    expect(activeCleanup(undefined, 'full')).toBeUndefined()
    expect(activeCleanup(on, 'none')).toBeUndefined()
  })

  it('is the choice as is when some file can be cleaned', () => {
    expect(activeCleanup(on, 'full')).toEqual(on)
    expect(activeCleanup(on, 'partial')).toEqual(on)
  })
})
