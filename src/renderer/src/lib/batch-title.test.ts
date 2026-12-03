import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { batchTitle } from './batch-title'

const t = ((key: string, o: { count: number }) => `${key}:${o.count}`) as unknown as TFunction

describe('batchTitle', () => {
  it('names the TMDB works, joined by bullets, over the folder name', () => {
    expect(batchTitle({ name: 'Season 1', total: 3, works: ['Frieren', 'Dandadan'] }, t)).toBe(
      'Frieren • Dandadan'
    )
  })

  it('falls back to the folder name, then to the loose-files label', () => {
    expect(batchTitle({ name: 'Season 1', total: 3 }, t)).toBe('Season 1')
    expect(batchTitle({ name: null, total: 3, works: [] }, t)).toBe('batch.files.fromFiles:3')
  })
})
