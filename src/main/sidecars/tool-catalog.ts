/** What the app knows about each video tool, independently of the download manifest. */
export interface VideoTool {
  name: string
  /** Package that ships the tool, named in the "install it" messages. */
  package: string
  /** Optional tools never block `ready`, are not offered for download and raise no notice. */
  required: boolean
  /** Oldest system installation the app accepts. The downloaded copy stays pinned by the manifest. */
  minSystemVersion: string
  /** First group: the version in the output of the probe. */
  versionLine: RegExp
  /** Folder under `%ProgramFiles%` where the official Windows installer puts the tool. */
  windowsInstallDir?: string
}

const mkvtoolnix = (name: string): VideoTool => ({
  name,
  package: 'mkvtoolnix',
  required: true,
  minSystemVersion: '103.0',
  versionLine: new RegExp(`^${name} v(\\d+(?:\\.\\d+)*)`, 'm'),
  // Its installer does not add this folder to `PATH`.
  windowsInstallDir: 'MKVToolNix'
})

export const VIDEO_TOOLS: readonly VideoTool[] = [
  mkvtoolnix('mkvmerge'),
  mkvtoolnix('mkvextract'),
  {
    name: 'ffmpeg',
    package: 'ffmpeg',
    required: false,
    minSystemVersion: '9.0.2',
    // `9.0.2`, `n9.1`, `6.1.1-3ubuntu5`. Git snapshots (`N-1180…`, `2026-01-01-git-…`) carry no
    // release number, hence at most three digits in the major.
    versionLine: /^ffmpeg version n?(\d{1,3}(?:\.\d+)*)(?![\d.])/m
  }
]

export const findVideoTool = (name: string): VideoTool | undefined =>
  VIDEO_TOOLS.find((t) => t.name === name)

export function parseToolVersion(name: string, output: string): string | null {
  return findVideoTool(name)?.versionLine.exec(output)?.[1] ?? null
}

/** Numeric, segment by segment; a missing segment counts as zero. */
export function meetsMinimum(version: string, minimum: string): boolean {
  const a = version.split('.').map(Number)
  const b = minimum.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff > 0
  }
  return true
}

/** Argumentos de sonda por ferramenta (ffmpeg usa `-version`). */
export function probeArgs(toolName: string): string[] {
  return toolName === 'ffmpeg' ? ['-version'] : ['--version']
}
