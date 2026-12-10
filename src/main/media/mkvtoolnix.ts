/** Parsed event from mkvtoolnix `--gui-mode` output. */
export type GuiEvent =
  | { readonly type: 'progress'; readonly percent: number }
  | { readonly type: 'warning' | 'error'; readonly message: string }

export function parseGuiLine(line: string): GuiEvent | null {
  const m = /^#GUI#(progress|warning|error)\s*(.*)$/.exec(line.trim())
  if (!m) return null
  if (m[1] === 'progress') {
    const p = /(\d{1,3})%/.exec(m[2])
    return p ? { type: 'progress', percent: Math.min(100, Number(p[1])) } : null
  }
  return { type: m[1] as 'warning' | 'error', message: m[2] }
}

/** mkvtoolnix exit codes: 0 = ok, 1 = warnings (success), 2 or signal = error. */
export function interpretExit(code: number | null): 'ok' | 'warnings' | 'error' {
  return code === 0 ? 'ok' : code === 1 ? 'warnings' : 'error'
}

export interface MuxSubtitle {
  readonly path: string
  readonly language: string
  readonly name: string
  readonly default: boolean
}

export interface MuxPlan {
  readonly source: string
  /** Temporary output path (renamed to final destination only after success). */
  readonly output: string
  readonly subtitles: readonly MuxSubtitle[]
  /** Source subtitle track IDs (used to clear their `default` flag). */
  readonly sourceSubtitleTrackIds: readonly number[]
  /** Source subtitle track IDs excluded from output (e.g. previous BakaSub translation). */
  readonly dropSubtitleTrackIds?: readonly number[]
  readonly setDefault: boolean
  readonly keepOriginalSubtitles: boolean
}

/**
 * `mkvmerge` preserves all source tracks and attachments (including fonts). Per-file options
 * precede the input path; `0:` targets the single track in each subtitle file.
 */
export function buildMuxArgs(p: MuxPlan): string[] {
  const args = ['--gui-mode', '-o', p.output]
  if (!p.keepOriginalSubtitles) args.push('--no-subtitles')
  else {
    if (p.dropSubtitleTrackIds?.length)
      args.push('--subtitle-tracks', `!${p.dropSubtitleTrackIds.join(',')}`)
    if (p.setDefault)
      for (const id of p.sourceSubtitleTrackIds) args.push('--default-track-flag', `${id}:no`)
  }
  args.push(p.source)
  for (const s of p.subtitles)
    args.push(
      '--language',
      `0:${s.language}`,
      '--track-name',
      `0:${s.name}`,
      '--default-track-flag',
      `0:${s.default ? 'yes' : 'no'}`,
      s.path
    )
  return args
}

/** Builds arguments for a single `mkvextract` pass covering all requested tracks. */
export function buildExtractArgs(
  source: string,
  tracks: readonly { trackId: number; output: string }[]
): string[] {
  return ['--gui-mode', source, 'tracks', ...tracks.map((t) => `${t.trackId}:${t.output}`)]
}
