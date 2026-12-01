// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { JobResult, PreflightEstimate } from '@shared/ipc-contract'
import { LineFunnelInline, LineFunnelList } from './line-funnel'
import { lineFunnel, resultFunnel } from './line-funnel-counts'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const lines: PreflightEstimate['lines'] = {
  total: 389,
  cached: 58,
  toTranslate: 308,
  copies: 23,
  chunks: 11,
  skipped: 22,
  untranslated: 1
}

/** As recorded by estimates that predate the lines left out. */
const olderLines: PreflightEstimate['lines'] = {
  ...lines,
  skipped: undefined,
  untranslated: undefined
}

describe('lineFunnel', () => {
  it('one count, in order, adding up to the lines in the file', () => {
    const f = lineFunnel(lines)
    expect(f.file).toBe(412)
    expect(f.parts).toEqual([
      { stage: 'skipped', count: 22 },
      { stage: 'untranslated', count: 1 },
      { stage: 'cached', count: 58 },
      { stage: 'copies', count: 23 },
      { stage: 'toAi', count: 308 }
    ])
    expect(f.parts.reduce((n, p) => n + p.count, 0)).toBe(f.file)
  })

  it('drops the zero parts (nothing to translate, cache ignored)', () => {
    const allCached = { ...lines, total: 389, cached: 389, toTranslate: 0, copies: 0 }
    expect(lineFunnel(allCached).parts.map((p) => p.stage)).toEqual([
      'skipped',
      'untranslated',
      'cached'
    ])
    const noText = {
      ...lines,
      total: 0,
      cached: 0,
      toTranslate: 0,
      copies: 0,
      skipped: 4,
      untranslated: 0
    }
    expect(lineFunnel(noText)).toEqual({ file: 4, parts: [{ stage: 'skipped', count: 4 }] })
  })

  it('older estimates: the lines in the file are unknown, never zero', () => {
    const f = lineFunnel(olderLines)
    expect(f.file).toBeNull()
    expect(f.parts.map((p) => p.stage)).toEqual(['cached', 'copies', 'toAi'])
  })
})

describe('resultFunnel', () => {
  const result = (cache: JobResult['cache']): JobResult => ({
    outputs: [],
    warnings: [],
    cache,
    preflight: {
      model: { id: 'a/b', pricing: null, catalogFetchedAt: null },
      approximate: false,
      lines,
      tokens: { input: { low: 0, high: 0 }, output: { low: 0, high: 0 } },
      cost: null,
      decision: 'confirmed'
    }
  })

  it('uses what the job actually took from the cache, not the estimate', () => {
    const f = resultFunnel(result({ hits: 80, misses: 309, copies: 20 }))
    expect(f?.file).toBe(412)
    expect(f?.parts).toContainEqual({ stage: 'cached', count: 80 })
    expect(f?.parts).toContainEqual({ stage: 'copies', count: 20 })
    expect(f?.parts).toContainEqual({ stage: 'toAi', count: 289 })
    expect(f?.parts.reduce((n, p) => n + p.count, 0)).toBe(412)
  })

  it('is absent when the job did not record enough to add up', () => {
    expect(resultFunnel(result(undefined))).toBeNull()
    // Before the repeats were recorded: misses cannot be split.
    expect(resultFunnel(result({ hits: 80, misses: 309 }))).toBeNull()
    expect(
      resultFunnel({ ...result({ hits: 1, misses: 1, copies: 0 }), preflight: undefined })
    ).toBe(null)
  })
})

describe('LineFunnelList', () => {
  const rows = (): string[] =>
    within(screen.getByRole('list'))
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '')

  it('lists every stage by name, in order', () => {
    render(<LineFunnelList funnel={lineFunnel(lines)} />)
    expect(rows()).toEqual([
      'Lines in the file412',
      'Nothing to translate22',
      'Kept as is1',
      'From the cache58',
      'Repeats (translated once)23',
      'Sent to the AI308'
    ])
  })

  it('says the cache was ignored', () => {
    render(<LineFunnelList funnel={lineFunnel({ ...lines, cached: 0 })} cacheSkipped />)
    expect(screen.getByText('Cache ignored')).toBeTruthy()
    expect(screen.queryByText('From the cache')).toBeNull()
  })

  it('shows an unknown file count as a dash, and numbers in the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    render(<LineFunnelList funnel={lineFunnel({ ...olderLines, toTranslate: 12_345 })} />)
    expect(rows()[0]).toBe('Falas no arquivo—')
    expect(rows().at(-1)).toBe('Para a IA12.345')
  })
})

describe('LineFunnelInline', () => {
  it('uses the same names in one line', () => {
    const { container } = render(<LineFunnelInline funnel={lineFunnel(lines)} />)
    expect(container.textContent).toBe(
      '412 lines in the file · 22 nothing to translate · 1 kept as is · 58 from the cache · 23 repeats · 308 sent to the AI'
    )
  })

  it('in Portuguese, with the singular and the thousands separator', async () => {
    await i18n.changeLanguage('pt-BR')
    const { container } = render(
      <LineFunnelInline
        funnel={lineFunnel({ ...lines, toTranslate: 1_308, copies: 1, skipped: 1 })}
      />
    )
    expect(container.textContent).toBe(
      '1.369 falas no arquivo · 1 sem texto · 1 mantida · 58 do cache · 1 repetida · 1.308 para a IA'
    )
  })

  it('leaves the file count out when unknown, and appends extra facts', () => {
    const { container } = render(
      <LineFunnelInline funnel={lineFunnel(olderLines)} extra={['11 requests']} />
    )
    expect(container.textContent).toBe(
      '— lines in the file · 58 from the cache · 23 repeats · 308 sent to the AI · 11 requests'
    )
  })
})
