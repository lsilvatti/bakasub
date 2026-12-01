import { stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export interface PathLookupOptions {
  platform: string
  env: NodeJS.ProcessEnv
}

const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD'

/** Windows variable names are case-insensitive (`Path`), which a plain object does not honour. */
function readEnv(key: string, o: PathLookupOptions): string | undefined {
  if (o.platform !== 'win32') return o.env[key]
  const wanted = key.toUpperCase()
  return Object.entries(o.env).find(([k]) => k.toUpperCase() === wanted)?.[1]
}

/** `%ProgramFiles%\<folder>` on Windows; nothing elsewhere. */
export function programFilesDirs(folder: string, o: PathLookupOptions): string[] {
  const base = o.platform === 'win32' ? readEnv('ProgramFiles', o) : undefined
  return base ? [join(base, folder)] : []
}

/**
 * Every file that could be `name` in the user's `PATH` and then in `extraDirs`, in search order,
 * without a shell. Relative and empty entries are skipped: they would run whatever sits in the
 * current directory.
 */
export async function findOnPath(
  name: string,
  o: PathLookupOptions,
  extraDirs: readonly string[] = []
): Promise<string[]> {
  const windows = o.platform === 'win32'
  const dirs = (readEnv('PATH', o) ?? '')
    .split(windows ? ';' : ':')
    .map((dir) => (windows ? dir.replaceAll('"', '') : dir))
    .concat(extraDirs)
    .filter((dir) => isAbsolute(dir))
  const files = windows
    ? (readEnv('PATHEXT', o) || DEFAULT_PATHEXT)
        .split(';')
        .filter(Boolean)
        .map((ext) => name + ext.toLowerCase())
    : [name]

  const found = new Set<string>()
  for (const dir of dirs) {
    for (const file of files) {
      const candidate = join(dir, file)
      if (await isFile(candidate)) found.add(candidate)
    }
  }
  return [...found]
}

export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}
