import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { scanBlocks, type ScannedItem } from './block-scanner'

/** Compact view: "cue:<index|-> <text>" or "unparsed:<reason> <raw>". */
function view(input: string): string[] {
  return scanBlocks(input).map((it) =>
    it.kind === 'cue'
      ? `cue:${it.index ? it.index.raw : '-'} ${JSON.stringify(input.slice(it.textStart, it.end))}`
      : `unparsed:${it.reason} ${JSON.stringify(input.slice(it.start, it.end))}`
  )
}

const T1 = '00:00:01,000 --> 00:00:02,000'
const T2 = '00:00:03,000 --> 00:00:04,000'
const T3 = '00:00:05,000 --> 00:00:06,000'

describe('scanBlocks: standard structure', () => {
  it('scans two cues separated by a blank line', () => {
    expect(view(`1\n${T1}\nOlá\n\n2\n${T2}\nMundo\n`)).toEqual(['cue:1 "Olá"', 'cue:2 "Mundo"'])
  })

  it('preserves internal EOLs in multi-line cues', () => {
    expect(view(`1\n${T1}\n- Oi\n- Olá\n`)).toEqual(['cue:1 "- Oi\\n- Olá"'])
  })

  it('handles CRLF and files without a trailing newline', () => {
    expect(view(`1\r\n${T1}\r\nOlá\r\n\r\n2\r\n${T2}\r\nFim`)).toEqual([
      'cue:1 "Olá"',
      'cue:2 "Fim"'
    ])
  })

  it('handles mixed EOLs in the same file', () => {
    expect(view(`1\r\n${T1}\nA\r\nB\r\n\n2\n${T2}\rC`)).toEqual(['cue:1 "A\\r\\nB"', 'cue:2 "C"'])
  })

  it('handles extra blank and whitespace-only lines between cues', () => {
    expect(view(`\n\n1\n${T1}\nA\n   \n\n\t\n2\n${T2}\nB\n\n\n`)).toEqual([
      'cue:1 "A"',
      'cue:2 "B"'
    ])
  })

  it('handles cue without text', () => {
    const [c] = scanBlocks(`1\n${T1}\n\n2\n${T2}\nB\n`)
    expect(c.kind === 'cue' && c.timingEol).toBe('')
    expect(view(`1\n${T1}\n\n2\n${T2}\nB\n`)).toEqual(['cue:1 ""', 'cue:2 "B"'])
  })

  it('records header EOL on timing when text is present', () => {
    const [c] = scanBlocks(`1\r\n${T1}\r\nA`)
    expect(c.kind === 'cue' && c.timingEol).toBe('\r\n')
    expect(c.kind === 'cue' && c.index).toEqual({ raw: '1', eol: '\r\n' })
  })
})

describe('scanBlocks: recovery', () => {
  it('handles adjacent cues with no blank line between them', () => {
    expect(view(`1\n${T1}\nA\n2\n${T2}\nB\n3\n${T3}\nC\n`)).toEqual([
      'cue:1 "A"',
      'cue:2 "B"',
      'cue:3 "C"'
    ])
  })

  it('handles cues without index', () => {
    expect(view(`${T1}\nA\n\n${T2}\nB\n`)).toEqual(['cue:- "A"', 'cue:- "B"'])
  })

  it('handles cues without index and without blank line', () => {
    expect(view(`${T1}\nA\n${T2}\nB\n`)).toEqual(['cue:- "A"', 'cue:- "B"'])
  })

  it('handles duplicate, out-of-order, or padded indices', () => {
    expect(view(`7\n${T1}\nA\n\n7\n${T2}\nB\n\n 3 \n${T3}\nC\n`)).toEqual([
      'cue:7 "A"',
      'cue:7 "B"',
      'cue: 3  "C"'
    ])
  })

  it('keeps trailing number that is not previous index + 1 as cue text', () => {
    // Ambiguity resolved by the "previous + 1" rule; the parser reports it (SRT_AMBIGUOUS_INDEX).
    expect(view(`1\n${T1}\nTenho\n42\n${T2}\nB\n`)).toEqual(['cue:1 "Tenho\\n42"', 'cue:- "B"'])
  })

  it('marks orphan text after a blank line as unparsed', () => {
    expect(view(`1\n${T1}\nA\n\ncontinuação solta\n\n2\n${T2}\nB\n`)).toEqual([
      'cue:1 "A"',
      'unparsed:orphan-text "continuação solta"',
      'cue:2 "B"'
    ])
  })

  it('marks leading garbage before the first cue as orphan-text', () => {
    expect(view(`Título do arquivo\n\n1\n${T1}\nA\n`)).toEqual([
      'unparsed:orphan-text "Título do arquivo"',
      'cue:1 "A"'
    ])
  })

  it('unreadable "-->" line: bad-timing block includes index and text', () => {
    expect(view(`1\n00:00:01,000 --> quebrado\nA\n\n2\n${T2}\nB\n`)).toEqual([
      'unparsed:bad-timing "1\\n00:00:01,000 --> quebrado\\nA"',
      'cue:2 "B"'
    ])
  })

  it('stray index without timing: empty-block', () => {
    expect(view(`1\n${T1}\nA\n\n99\n\n2\n${T2}\nB\n`)).toEqual([
      'cue:1 "A"',
      'unparsed:empty-block "99"',
      'cue:2 "B"'
    ])
  })

  it('produces no items for empty or whitespace-only input', () => {
    expect(scanBlocks('')).toEqual([])
    expect(scanBlocks(' \n\r\n\t')).toEqual([])
  })
})

describe('scanBlocks: line numbers', () => {
  it('points line to the index (or timing) line of each item', () => {
    const items = scanBlocks(`1\n${T1}\nA\n\nlixo\n\n${T2}\nB\n`)
    expect(items.map((i) => i.line)).toEqual([1, 5, 7])
  })
})

describe('scanBlocks: properties', () => {
  const lineGen = fc.constantFrom(
    '1',
    '12',
    ' 3 ',
    T1,
    T2,
    '00:00:01.5 --> 00:00:02',
    '00:00:01,000 --> lixo',
    'Olá',
    '- Oi',
    '{\\an8}x',
    '<i>t</i>',
    '',
    '   ',
    'texto solto',
    '99'
  )
  const eolGen = fc.constantFrom('\n', '\r\n', '\r')
  const doc = fc
    .array(fc.tuple(lineGen, eolGen), { maxLength: 30 })
    .chain((ls) =>
      fc
        .boolean()
        .map((nl) => ls.map(([l, e], k) => l + (k === ls.length - 1 && !nl ? '' : e)).join(''))
    )

  const checkCoverage = (input: string, items: ScannedItem[]): boolean => {
    let prev = 0
    for (const it of items) {
      if (it.start < prev || it.end < it.start) return false
      // Anything left between items must be EOL/whitespace only.
      if (!/^\s*$/.test(input.slice(prev, it.start))) return false
      prev = it.end
    }
    return /^\s*$/.test(input.slice(prev))
  }

  it('items are ordered, non-overlapping, and separated only by whitespace', () => {
    fc.assert(fc.property(doc, (input) => checkCoverage(input, scanBlocks(input))))
  })

  it('leaves no non-empty content outside items', () => {
    fc.assert(
      fc.property(doc, (input) => {
        const items = scanBlocks(input)
        const covered = items.map((i) => input.slice(i.start, i.end)).join('')
        return covered.replace(/\s/g, '') === input.replace(/\s/g, '')
      })
    )
  })

  it('covers any arbitrary string without throwing', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 200 }), (s) =>
        checkCoverage(s, scanBlocks(s))
      )
    )
  })
})

describe('scanBlocks: ambiguous adjacent index', () => {
  const T = '00:00:01,000 --> 00:00:02,000'
  const T2 = '00:00:03,000 --> 00:00:04,000'

  it('adjacent with previous index + 1: remains an index', () => {
    const items = scanBlocks(`1\n${T}\nTexto\n2\n${T2}\nFim\n`)
    expect(items.map((i) => i.kind)).toEqual(['cue', 'cue'])
    expect(items[1]).toMatchObject({ index: { raw: '2' } })
    expect((items[1] as { ambiguousIndex?: unknown }).ambiguousIndex).toBeUndefined()
  })

  it('adjacent with another number: stays in previous cue text and next cue has no index', () => {
    const src = `1\n${T}\nEm\n1999\n${T2}\nFim\n`
    const items = scanBlocks(src)
    expect(items).toHaveLength(2)
    expect(src.slice(items[0].start, items[0].end)).toBe(`1\n${T}\nEm\n1999`)
    expect(items[1]).toMatchObject({
      index: null,
      ambiguousIndex: { line: 4, value: '1999' }
    })
  })

  it('with a preceding blank line, any number is treated as an index', () => {
    const items = scanBlocks(`1\n${T}\nTexto\n\n1999\n${T2}\nFim\n`)
    expect(items[1]).toMatchObject({ index: { raw: '1999' } })
  })
})
