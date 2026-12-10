import { describe, expect, it } from 'vitest'
import { archivedArtifacts } from './archive'

const preflight = {
  estimate: { decision: 'confirmed' },
  coverage: { total: 1 },
  repeats: { group: 'g', hashes: [], tokens: [] }
}

describe('archivedArtifacts', () => {
  it('keeps preflight without repeats and promotes the extracted track language', () => {
    const out = archivedArtifacts(
      { kind: 'translate', trackId: 3 },
      {
        probe: { tracks: [] },
        extract: { files: [{ trackId: 3, language: 'ja', path: '/x' }] },
        mux: { output: '/o', warnings: [] },
        preflight,
        patch: {},
        reestimate: true
      }
    )
    expect(out).toEqual({
      preflight: { estimate: preflight.estimate, coverage: preflight.coverage },
      archived: { sourceLang: 'ja' }
    })
  })

  it('is idempotent when archiving twice', () => {
    const spec = { kind: 'translate', trackId: 3 }
    const once = archivedArtifacts(spec, {
      extract: { files: [{ trackId: 3, language: 'ja' }] },
      preflight
    })
    expect(archivedArtifacts(spec, once)).toEqual(once)
  })

  it('returns {} without throwing for missing or legacy job artifacts', () => {
    expect(archivedArtifacts({ kind: 'extract' }, null)).toEqual({})
    expect(archivedArtifacts({ kind: 'translate' }, undefined)).toEqual({})
    expect(archivedArtifacts('lixo', {})).toEqual({})
  })
})
