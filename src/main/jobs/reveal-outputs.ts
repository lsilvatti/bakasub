import { access } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface RevealResult {
  /** Files shown (one per folder: showing two files of one folder would open it twice). */
  revealed: string[]
  /** Registered outputs that no longer exist on disk. */
  missing: string[]
}

/**
 * Shows a job's outputs in the file manager. The paths come from the result the job recorded,
 * never from the renderer, so the channel cannot be used to open an arbitrary file.
 */
export async function revealOutputs(
  outputs: readonly string[],
  deps: {
    exists?: (path: string) => Promise<boolean>
    show: (path: string) => void
  }
): Promise<RevealResult> {
  const exists =
    deps.exists ??
    ((p) =>
      access(p).then(
        () => true,
        () => false
      ))
  const revealed: string[] = []
  const missing: string[] = []
  const folders = new Set<string>()
  for (const path of outputs) {
    if (!(await exists(path))) {
      missing.push(path)
      continue
    }
    if (folders.has(dirname(path))) continue
    folders.add(dirname(path))
    deps.show(path)
    revealed.push(path)
  }
  return { revealed, missing }
}
