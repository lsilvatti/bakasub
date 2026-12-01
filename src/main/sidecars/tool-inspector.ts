import { stat } from 'node:fs/promises'
import type { ProcessRunner } from './process-runner'
import { probeArgs } from './tool-catalog'
import type { Log } from './types'

export type ProbeOutcome = { ran: true; output: string } | { ran: false }

export interface InspectOptions {
  /** Ignore a finished probe and run the binary again (an in-flight one is still shared). */
  fresh?: boolean
}

/** First launch on Windows may wait for the antivirus scan. */
const PROBE_TIMEOUT_MS = 15_000

/**
 * "Does this binary run?" Successful answers are reused while the file keeps its size and mtime,
 * so a job does not spawn an extra process per step. Failures are never kept.
 */
export class ToolInspector {
  private readonly cache = new Map<
    string,
    { stamp: string; settled: boolean; result: Promise<ProbeOutcome> }
  >()

  constructor(
    private readonly runner: Pick<ProcessRunner, 'run'>,
    private readonly log: Log,
    private readonly timeoutMs = PROBE_TIMEOUT_MS
  ) {}

  async inspect(
    name: string,
    path: string,
    env: Record<string, string>,
    opts: InspectOptions = {}
  ): Promise<ProbeOutcome> {
    let stamp: string
    try {
      const s = await stat(path)
      stamp = `${s.mtimeMs}:${s.size}:${JSON.stringify(env)}`
    } catch {
      return { ran: false }
    }
    const hit = this.cache.get(path)
    if (hit && hit.stamp === stamp && !(opts.fresh && hit.settled)) return hit.result

    const entry = { stamp, settled: false, result: this.probe(name, path, env) }
    this.cache.set(path, entry)
    const outcome = await entry.result
    entry.settled = true
    if (!outcome.ran && this.cache.get(path) === entry) this.cache.delete(path)
    return outcome
  }

  private async probe(
    name: string,
    path: string,
    env: Record<string, string>
  ): Promise<ProbeOutcome> {
    try {
      const res = await this.runner.run(path, probeArgs(name), { env, timeoutMs: this.timeoutMs })
      if (res.code === 0) return { ran: true, output: res.stdout }
      this.log.warn(`${name} não executou: ${path} (código ${res.code})`)
    } catch (err) {
      this.log.warn(`${name} não executou: ${path}`, err)
    }
    return { ran: false }
  }
}
