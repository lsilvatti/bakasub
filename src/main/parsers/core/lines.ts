/** Physical file line with offsets for lossless slicing. */
export interface Line {
  /** Offset of the line's first character. */
  start: number
  /** Offset immediately after the last content character (before EOL). */
  end: number
  /** Offset immediately after the EOL. */
  next: number
  text: string
  eol: string
  /** 1-based. */
  no: number
}

/** Splits into lines while preserving each line's actual EOL (`\n`, `\r\n`, or `\r`). */
export function splitLines(input: string): Line[] {
  const lines: Line[] = []
  let pos = 0
  while (pos < input.length) {
    let end = pos
    while (end < input.length && input.charCodeAt(end) !== 10 && input.charCodeAt(end) !== 13) end++
    let next = end
    if (input.charCodeAt(end) === 13 && input.charCodeAt(end + 1) === 10) next = end + 2
    else if (end < input.length) next = end + 1
    lines.push({
      start: pos,
      end,
      next,
      text: input.slice(pos, end),
      eol: input.slice(end, next),
      no: lines.length + 1
    })
    pos = next
  }
  return lines
}
