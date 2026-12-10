import type { SubtitleTextFormat } from '../../shared/ipc-contract'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, stat, unlink } from 'node:fs/promises'
import type { SubtitleTrack } from '../media/mkv-probe'
import { outputNames } from '../media/naming'
import { replaceFile } from '../media/replace-file'
import type { JobStep } from '../../shared/ipc-contract'

export interface FileArtifact {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

/** Per-step outputs persisted in `jobs.artifacts` for step-level retry. */
export interface Artifacts {
  probe?: { tracks: SubtitleTrack[]; mp4?: true }
  extract?: {
    files: (FileArtifact & { trackId: number; format: SubtitleTextFormat; language?: string })[]
  }
  translate?: {
    file: FileArtifact & { format: SubtitleTextFormat }
    failedLines: import('../../shared/ipc-contract').FailedLine[]
    usage: NonNullable<import('../../shared/ipc-contract').JobResult['usage']>
    cache: NonNullable<import('../../shared/ipc-contract').JobResult['cache']>
    /** Term consistency pass report (absent on older jobs). */
    consistency?: import('../../shared/ipc-contract').TermConsistencyReport
    /** Present only on jobs with subtitle cleanup enabled. */
    cleanup?: import('../../shared/ipc-contract').SubtitleCleanupReport
  }
  preflight?: {
    estimate: import('../../shared/ipc-contract').PreflightEstimate
    /** Full `CoverageReport` served by `jobs:preflight`. */
    coverage: import('../parsers').CoverageReport
    /** System Prompt and sent blocks (absent on older jobs). */
    prompt?: import('../../shared/ipc-contract').PromptSummary
    /** Sample lines shown in cost confirmation (absent on older jobs). */
    sample?: import('../../shared/ipc-contract').PreflightSampleLine[]
    /**
     * Cache keys of lines going to the LLM so batch totals count cross-file repeats once
     * (`batch/batch-preflight.ts`). Set only for cached batch jobs awaiting confirmation;
     * cleared on confirm or cancel.
     */
    repeats?: RepeatKeys
  }
  /**
   * Set when preflight is re-run from review (`jobs:set-memory`): forces confirmation even below
   * `preflight.autoConfirmBelowUsd`. Consumed by the preflight step.
   */
  reestimate?: true
  /**
   * Retry of a job whose estimate was already accepted: preflight re-runs (Job Memory may have
   * changed) without pausing for confirmation again unless free quota is insufficient. Consumed
   * by the preflight step.
   */
  preconfirmed?: true
  /**
   * Retry of untranslated lines (`jobs:retry-lines`): starts from `base` (copied in workdir),
   * sends only `cueIds` to the LLM, and replaces prior outputs in place. `previous` restores the
   * prior state on cancellation.
   */
  patch?: {
    base: FileArtifact & { format: SubtitleTextFormat }
    cueIds: number[]
    previous: {
      status: 'completed-with-warnings'
      result: import('../../shared/ipc-contract').JobResult
      /** Prior artifacts (`translate.file` = `base`), restored on cancellation. */
      artifacts: Omit<Artifacts, 'patch'>
      /** Previously published subtitle path (replaced in place). */
      subtitle?: string
      /** Previously muxed MKV path (replaced in place). */
      mkv?: string
    }
  }
  /**
   * Uncached retranslation of a completed job (`jobs:retranslate`): holds prior output paths to
   * replace atomically on completion; cancelling or failing leaves them untouched.
   */
  replace?: {
    /** Subtitle published by the previous job. */
    subtitle?: string
    /** MKV muxed by the previous job. */
    mkv?: string
  }
  /**
   * Present only on archived jobs (`jobs.archived_at`): metadata promoted by `jobs/archive.ts`
   * from pruned resume steps so job details remain complete.
   */
  archived?: { sourceLang?: string }
  validate?: { ok: true }
  write?: { outputs: string[] }
  mux?: { output: string; warnings: string[] }
}

export async function fileArtifact(path: string): Promise<FileArtifact> {
  const { size } = await stat(path)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return { path, size, sha256: hash.digest('hex') }
}

/** Returns true if the artifact file still exists with matching size and SHA-256. */
export async function verifyArtifact(a: FileArtifact): Promise<boolean> {
  try {
    const now = await fileArtifact(a.path)
    return now.size === a.size && now.sha256 === a.sha256
  } catch {
    return false
  }
}

/** A step is complete when its artifact record exists and its referenced files verify. */
export async function isStepComplete(step: JobStep, a: Artifacts): Promise<boolean> {
  switch (step) {
    case 'probe':
      return a.probe !== undefined
    case 'extract':
      return a.extract !== undefined && (await allValid(a.extract.files))
    case 'translate':
      return a.translate !== undefined && (await verifyArtifact(a.translate.file))
    case 'preflight':
      return a.preflight !== undefined
    case 'validate':
      return a.validate !== undefined
    case 'write':
    case 'mux':
      // Final outputs are never reused on retry (jobs only fail before they are written).
      return false
  }
}

async function allValid(files: readonly FileArtifact[]): Promise<boolean> {
  for (const f of files) if (!(await verifyArtifact(f))) return false
  return true
}

/** Copies to a `.partial` sibling and atomically renames to avoid leaving half-written files. */
export async function atomicCopy(src: string, finalPath: string): Promise<void> {
  const partial = outputNames.partial(finalPath)
  try {
    await copyFile(src, partial)
    await replaceFile(partial, finalPath)
  } catch (err) {
    await unlink(partial).catch(() => undefined)
    throw err
  }
}

/**
 * Cache keys for uncached lines in a job: `group` is the Job Memory key without the context hash
 * (`cacheGroupKey`); `hashes[i]` (16-hex prefix of the context hash, negligible collision risk
 * within a batch) corresponds to `tokens[i]` source tokens.
 */
export interface RepeatKeys {
  group: string
  hashes: string[]
  tokens: number[]
}
