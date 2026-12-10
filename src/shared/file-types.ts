/** Accepted extensions (validated by Main, classified by renderer). Keep dependency-free: imported by preload. */
export const MEDIA_EXTENSIONS = ['.mkv', '.mp4'] as const
export const SUBTITLE_EXTENSIONS = ['.srt', '.ass', '.ssa', '.vtt'] as const

export type SourceKind = 'video' | 'subtitle'

/** Filename heuristic for pre-probe warnings; Main decides from file contents. */
export const isMp4 = (path: string): boolean => path.toLowerCase().endsWith('.mp4')

/** Filename-based classification (Main revalidates contents). Returns `null` for unsupported formats. */
export function sourceKindOf(path: string): SourceKind | null {
  const dot = path.lastIndexOf('.')
  const ext = dot === -1 ? '' : path.slice(dot).toLowerCase()
  if ((MEDIA_EXTENSIONS as readonly string[]).includes(ext)) return 'video'
  if ((SUBTITLE_EXTENSIONS as readonly string[]).includes(ext)) return 'subtitle'
  return null
}
