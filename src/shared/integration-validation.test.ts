import { describe, expect, it } from 'vitest'
import {
  inspectMappingPath,
  inspectMappingPattern,
  mappingPrefixKeyOrNull,
  MAPPING_PATTERN_MAX_WILDCARDS
} from './integration-validation'

describe('inspectMappingPath', () => {
  it('rejects //server/share instead of collapsing it to /server/share', () => {
    expect(inspectMappingPath('//nas/media/tv')).toEqual({ ok: false, reason: 'ambiguous_unc' })
    expect(inspectMappingPath('//nas')).toEqual({ ok: false, reason: 'ambiguous_unc' })
  })

  it('still accepts backslash UNC, POSIX and drive paths', () => {
    const unc = inspectMappingPath('\\\\nas\\media\\tv')
    expect(unc.ok && unc.parsed.kind).toBe('win-unc')
    const posix = inspectMappingPath('/nas/media/tv')
    expect(posix.ok && posix.parsed.segments).toEqual(['nas', 'media', 'tv'])
    const root = inspectMappingPath('/')
    expect(root.ok && root.parsed.kind).toBe('posix')
    const drive = inspectMappingPath('D:\\media')
    expect(drive.ok && drive.parsed.kind).toBe('win-drive')
  })
})

describe('inspectMappingPattern', () => {
  it('accepts * wildcards in POSIX, Windows drive and Windows UNC segments', () => {
    const posix = inspectMappingPattern('/mnt/*/animes')
    expect(posix.ok).toBe(true)
    if (posix.ok) {
      expect(posix.parsed.segments).toEqual(['mnt', '*', 'animes'])
      expect(posix.parsed.wildcardCount).toBe(1)
    }

    const drive = inspectMappingPattern('D:\\Series\\*\\disk*')
    expect(drive.ok).toBe(true)
    if (drive.ok) {
      expect(drive.parsed.compareSegments).toEqual(['series', '*', 'disk*'])
      expect(drive.parsed.wildcardCount).toBe(2)
    }

    const unc = inspectMappingPattern('\\\\nas\\media\\*')
    expect(unc.ok).toBe(true)
    if (unc.ok) {
      expect(unc.parsed.segments).toEqual(['*'])
      expect(unc.parsed.wildcardCount).toBe(1)
    }
  })

  it('rejects ** double wildcards, UNC root wildcards, and excessive wildcards', () => {
    expect(inspectMappingPattern('/mnt/**/animes')).toEqual({
      ok: false,
      reason: 'double_wildcard'
    })
    expect(inspectMappingPattern('/mnt/a**b')).toEqual({
      ok: false,
      reason: 'double_wildcard'
    })
    expect(inspectMappingPattern('\\\\*\\media\\tv')).toEqual({
      ok: false,
      reason: 'wildcard_in_unc_root'
    })
    expect(inspectMappingPattern('\\\\nas\\*\\tv')).toEqual({
      ok: false,
      reason: 'wildcard_in_unc_root'
    })
    const tooMany =
      '/' +
      Array(MAPPING_PATTERN_MAX_WILDCARDS + 1)
        .fill('*')
        .join('/')
    expect(inspectMappingPattern(tooMany)).toEqual({
      ok: false,
      reason: 'too_many_wildcards'
    })
  })

  it('produces consistent comparison keys for wildcard patterns', () => {
    expect(mappingPrefixKeyOrNull('D:\\Series\\*\\')).toBe(mappingPrefixKeyOrNull('d:/series/*'))
    expect(mappingPrefixKeyOrNull('/Media/*')).not.toBe(mappingPrefixKeyOrNull('/media/*'))
  })
})
