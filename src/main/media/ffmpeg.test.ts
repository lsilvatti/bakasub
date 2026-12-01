import { describe, expect, it } from 'vitest'
import { stripDefaultFont } from './ffmpeg'

describe('stripDefaultFont', () => {
  // As ffmpeg writes a GPAC-made MP4: the track's default style around every line.
  it('drops the font face and size of the track style, with their closing tags', () => {
    expect(
      stripDefaultFont(
        '1\n00:00:01,218 --> 00:00:03,814\n<font face="Serif" size="26">Wirklich!\nDen Ort.</font>\n'
      )
    ).toBe('1\n00:00:01,218 --> 00:00:03,814\nWirklich!\nDen Ort.\n')
  })

  it('keeps italics, bold, underline and colors, also nested in the removed tag', () => {
    expect(
      stripDefaultFont(
        '<font face="Serif" size="18"><i>a</i> <b>b</b> <font color="#ff0000">red</font> <u>c</u></font>'
      )
    ).toBe('<i>a</i> <b>b</b> <font color="#ff0000">red</font> <u>c</u>')
  })

  it('a tag with a color keeps only the color', () => {
    expect(stripDefaultFont('<font face="Serif" size="18" color="#ffff00">x</font>')).toBe(
      '<font color="#ffff00">x</font>'
    )
  })

  it('leaves text without font tags, and a stray closing tag, as they are', () => {
    expect(stripDefaultFont('2 < 3 <i>ok</i></font>')).toBe('2 < 3 <i>ok</i></font>')
  })
})
