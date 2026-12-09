import { describe, expect, it } from 'vitest'
import { inspectMappingPath } from './integration-validation'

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
