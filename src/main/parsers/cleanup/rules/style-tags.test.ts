import { describe, expect, it } from 'vitest'
import { vttFormat } from '../../vtt'
import { cleanDocument } from '../clean-document'
import { cleaned, cuesOf, TAGS } from '../test-support'

describe('remover tags de estilo: SRT', () => {
  it.each([
    ['<i>Oi</i>', 'Oi'],
    ['<b><u><s>Oi</s></u></b>', 'Oi'],
    ['<font color="#fff">Oi</font>', 'Oi'],
    ['<c.x><v Bob><lang en>Oi</lang></v></c>', 'Oi'],
    ['<I>Oi</I>', 'Oi'],
    ['{\\i1}Oi{\\i0}', 'Oi'],
    ['{\\alpha&H80&}Oi', 'Oi'],
    ['{\\t(0,500,\\an5\\fs30)}Oi', 'Oi'],
    ['{\\an8}Oi', '{\\an8}Oi'],
    ['{\\an8\\i1}Oi', '{\\an8}Oi'],
    ['{\\i1\\a6}Oi', '{\\a6}Oi'],
    ['{\\pos(10,20)\\fs30\\c&H00FF&}Oi', '{\\pos(10,20)}Oi'],
    ['{\\an8}{\\b1}Oi', '{\\an8}Oi'],
    ['<i>...</i>', '...'],
    ['<i>♪</i>', '♪'],
    ['<i>5</i>', '5'],
    ['<i>a <3 b < c <br> {risos}</i>', 'a <3 b < c <br> {risos}'],
    ['A <i> B</i>', 'A B'],
    ['<i> A </i>', 'A'],
    ['{\\an8}\n<i>A</i>', '{\\an8}\nA'],
    ['<i></i>\nA', 'A'],
    ['A\n<i> </i>', 'A'],
    ['{\\an8}<i></i>\nA', '{\\an8}A'],
    ['A  B\n<i>C</i>', 'A  B\nC'],
    ['<<i>i>Oi', 'Oi'],
    ['{\\{\\i1}b1}Oi', 'Oi'],
    ['<i>00:00:09,000 --> 00:00:10,000</i>', '00:00:09,000 -> 00:00:10,000']
  ])('%j → %j', (input, expected) => {
    expect(cleaned('srt', input, TAGS)).toBe(expected)
  })

  it.each(['<i></i>', '<i> </i>', '{\\i1}{\\i0}', '{\\an8}<b></b>'])(
    '%j não tem texto visível: a fala sai',
    (input) => {
      expect(cleaned('srt', input, TAGS)).toBeNull()
    }
  )
})

describe('remover tags de estilo: WebVTT', () => {
  it.each([
    ['<c.yellow.bg_blue>Oi</c>', 'Oi'],
    ['<i><b><u>Oi</u></b></i>', 'Oi'],
    ['<v Bob>Oi', 'Oi'],
    ['<v.loud Bob>Oi</v>', 'Oi'],
    ['<lang en>Oi</lang>', 'Oi'],
    ['<00:01.200>A <00:01.500>B', 'A B'],
    ['Ka<00:01.200>ra', 'Kara'],
    ['<ruby>漢<rt>kan</rt>字<rt>ji</rt></ruby>', '漢字'],
    ['<ruby>漢<rt>kan</ruby> A', '漢 A'],
    ['<rt>sem fechamento', 'sem fechamento'],
    ['<ruby>A<rt><i>x\ny</i></rt></ruby>\nB', 'A\nB'],
    ['<i>A &amp; B</i>', 'A &amp; B'],
    ['<i>...</i>', '...'],
    ['<b>&</b>amp;', '&amp;amp;'],
    ['<i>00:09.000 --> 00:10.000</i>', '00:09.000 --&gt; 00:10.000'],
    ['<font>Oi</font>', '<font>Oi</font>']
  ])('%j → %j', (input, expected) => {
    expect(cleaned('vtt', input, TAGS)).toBe(expected)
  })

  it.each(['<i></i>', '<i>&nbsp;</i>', '<ruby><rt>só leitura</rt></ruby>'])(
    '%j não tem texto visível: a fala sai',
    (input) => {
      expect(cleaned('vtt', input, TAGS)).toBeNull()
    }
  )

  it('mantém o falante de <v>, as configurações e o bloco STYLE', () => {
    const src =
      'WEBVTT\n\nSTYLE\n::cue(v) { color: red }\n\n00:01.000 --> 00:02.000 align:end\n<v Ana>Oi</v>\n'
    const { doc } = cleanDocument(vttFormat.parse(src), TAGS)
    expect(cuesOf(doc)[0].actor).toBe('Ana')
    expect(vttFormat.serialize(doc)).toBe(src.replace('<v Ana>Oi</v>', 'Oi'))
  })
})
