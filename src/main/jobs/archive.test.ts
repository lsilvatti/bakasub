import { describe, expect, it } from 'vitest'
import { archivedArtifacts } from './archive'

const preflight = {
  estimate: { decision: 'confirmed' },
  coverage: { total: 1 },
  repeats: { group: 'g', hashes: [], tokens: [] }
}

describe('archivedArtifacts', () => {
  it('guarda o preflight sem as repetições e promove o idioma da faixa extraída', () => {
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

  it('arquivar duas vezes dá o mesmo resultado', () => {
    const spec = { kind: 'translate', trackId: 3 }
    const once = archivedArtifacts(spec, {
      extract: { files: [{ trackId: 3, language: 'ja' }] },
      preflight
    })
    expect(archivedArtifacts(spec, once)).toEqual(once)
  })

  it('artefatos ausentes ou de job antigo viram {} sem lançar', () => {
    expect(archivedArtifacts({ kind: 'extract' }, null)).toEqual({})
    expect(archivedArtifacts({ kind: 'translate' }, undefined)).toEqual({})
    expect(archivedArtifacts('lixo', {})).toEqual({})
  })
})
