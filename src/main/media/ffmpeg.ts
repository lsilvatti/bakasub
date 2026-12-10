export interface Mp4Extraction {
  /** MP4 track ID (`properties.number` from `mkvmerge -J`). */
  readonly streamId: number
  readonly output: string
}

/**
 * Extracts all requested tracks in a single MP4 pass, converting to SRT (preserving italic/bold).
 * `-copyts` preserves the source timeline so subtitles stay synced with `mkvmerge` output (without
 * it, ffmpeg shifts timestamps relative to file start). `-f mov` prevents ffmpeg from probing
 * the file as another format (e.g. playlists referencing external paths).
 */
export function buildSubtitleExtractArgs(
  source: string,
  tracks: readonly Mp4Extraction[]
): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-copyts',
    '-f',
    'mov',
    '-i',
    source,
    ...tracks.flatMap((t) => ['-map', `0:i:${t.streamId}`, '-c:s', 'srt', '-f', 'srt', t.output])
  ]
}

/**
 * MP4 tracks carry a default font/size style that ffmpeg repeats on every cue as `<font face size>`,
 * which would override the player's font. Strips those two attributes and removes any empty
 * `<font>` wrapper along with its closing tag, while keeping color, italic, bold, and underline.
 */
export function stripDefaultFont(srt: string): string {
  const kept: boolean[] = []
  return srt.replace(/<font\b[^>]*>|<\/font>/gi, (tag) => {
    if (tag.startsWith('</')) return (kept.pop() ?? true) ? tag : ''
    const rest = tag.replace(/\s+(?:face|size)="[^"]*"/gi, '')
    const keep = !/^<font\s*>$/i.test(rest)
    kept.push(keep)
    return keep ? rest : ''
  })
}
