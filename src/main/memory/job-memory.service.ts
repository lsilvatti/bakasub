import type {
  JobMemoryRepository,
  MemoryKey,
  MemoryStats
} from '../database/repositories/job-memory.repository'
import { AppError } from '../errors'
import { normalizeForHash } from '../parsers'
import { validateTranslation, type InlineLexer, type SubtitleDocument } from '../parsers'
import { computeContextHashes, type HashedUnit } from './context-hash'
import { canonicalLang, promptHash } from './memory-key'

const DAY_MS = 86_400_000

export type PruneDays = 1 | 3 | 7 | 30

/** Everything a job needs to query/write the cache: canonical key + format lexer. */
export interface MemoryContext {
  readonly key: MemoryKey
  /** Format lexer used to validate payloads against the current skeleton. */
  readonly lexInline: InlineLexer
  readonly sourceLang?: string
}

export interface MemoryHitResult {
  /** Translated payload already validated against the current cue skeleton. */
  readonly translated: string
  readonly unit: HashedUnit
}

export interface DocumentLookup {
  /** Keyed by `cueId`. */
  readonly hits: ReadonlyMap<number, MemoryHitResult>
  /**
   * Translatable cues without a valid cached translation, in document order, deduplicated by
   * context hash (the first cue in each group represents the rest; see `copies`).
   */
  readonly misses: readonly HashedUnit[]
  /**
   * Misses sharing the same context hash as a representative in `misses`, keyed by its `cueId`
   * (e.g., frame-by-frame animated signs). Only the representative is translated and reused across copies.
   */
  readonly copies: ReadonlyMap<number, readonly HashedUnit[]>
}

export interface ChunkEntry {
  readonly hashed: HashedUnit
  /** Translated payload returned by the LLM. */
  readonly translated: string
}

export interface CommitResult {
  readonly written: number
  /** `cueId`s whose translation failed validation and was not saved. */
  readonly rejected: readonly number[]
}

export interface JobMemoryServiceOptions {
  now?: () => number
  /** `true` while a job is active; pruning is rejected in this state. */
  isBusy?: () => boolean
}

/**
 * Job Memory policy over the repository: validated lookups, per-chunk transactional writes, and
 * pruning. Every hit is verified via `validateTranslation` (corrupt or incompatible entries count
 * as misses); each chunk write runs in a single transaction only if the job has not been cancelled.
 */
export class JobMemoryService {
  private readonly inflight = new Set<Promise<unknown>>()
  /** Tail of the serialized write queue (see `write`). */
  private writes: Promise<unknown> = Promise.resolve()
  private disposed = false
  private readonly now: () => number
  private readonly isBusy: () => boolean

  constructor(
    private readonly repo: JobMemoryRepository,
    options: JobMemoryServiceOptions = {}
  ) {
    this.now = options.now ?? Date.now
    this.isBusy = options.isBusy ?? (() => false)
  }

  /** Canonicalizes language and glossary. Throws `RangeError` for an invalid language tag. */
  static context(input: {
    targetLang: string
    model: string
    glossary: readonly unknown[]
    /** Preset style guidance (hashed into the key alongside the glossary). */
    stylePrompt?: string
    /** Job media scope (`mediaScope(spec.media?.details)`); defaults to `''` (unscoped cache). */
    mediaScope?: string
    lexInline: InlineLexer
    sourceLang?: string
  }): MemoryContext {
    return {
      key: {
        targetLang: canonicalLang(input.targetLang),
        model: input.model,
        promptHash: promptHash(input.glossary, input.stylePrompt),
        mediaScope: input.mediaScope ?? ''
      },
      lexInline: input.lexInline,
      sourceLang: input.sourceLang
    }
  }

  async lookupDocument(
    doc: SubtitleDocument<unknown>,
    ctx: MemoryContext,
    options: {
      /** Lookup without touching `last_used_at` (preflight), so cancelled preflights do not keep old entries alive. */
      peek?: boolean
      /**
       * For jobs ignoring saved translations: returns no hits (skips DB lookup) and treats everything
       * as a miss. Copies remain grouped so the representative write overwrites the existing cache entry.
       */
      skip?: boolean
    } = {}
  ): Promise<DocumentLookup> {
    const units = computeContextHashes(doc, { sourceLang: ctx.sourceLang })
    const rows = options.skip
      ? new Map<string, never>()
      : await this.repo.lookupMany(
          ctx.key,
          units.map((u) => u.hash)
        )

    const hits = new Map<number, MemoryHitResult>()
    const misses: HashedUnit[] = []
    const copies = new Map<number, HashedUnit[]>()
    const representative = new Map<string, number>()
    const touched: number[] = []
    for (const u of units) {
      const row = rows.get(u.hash)
      const valid =
        row !== undefined &&
        // Same normalization as the hash: cosmetic differences (NFC, NBSP, whitespace) across releases
        // still hit, while distinct normalized text (real hash collision) is rejected.
        normalizeForHash(row.sourceText) === normalizeForHash(u.unit.payload) &&
        validateTranslation(u.unit, row.translatedText, ctx.lexInline).length === 0
      if (valid) {
        hits.set(u.cueId, { translated: row.translatedText, unit: u })
        touched.push(row.id)
        continue
      }
      const rep = representative.get(u.hash)
      if (rep === undefined) {
        representative.set(u.hash, u.cueId)
        misses.push(u)
      } else {
        const group = copies.get(rep)
        if (group) group.push(u)
        else copies.set(rep, [u])
      }
    }
    if (!options.peek) await this.write(() => this.repo.touch(touched))
    return { hits, misses, copies }
  }

  /**
   * Persists a validated chunk in a single transaction. If aborted before starting, throws
   * `CANCELLED` without writing; an already-started transaction completes and shutdown waits for it.
   */
  async commitChunk(
    ctx: MemoryContext,
    entries: readonly ChunkEntry[],
    signal?: AbortSignal
  ): Promise<CommitResult> {
    if (this.disposed || signal?.aborted)
      throw new AppError('CANCELLED', 'Job memory write cancelled')

    const rejected: number[] = []
    const valid = entries.filter((e) => {
      const ok = validateTranslation(e.hashed.unit, e.translated, ctx.lexInline).length === 0
      if (!ok) rejected.push(e.hashed.cueId)
      return ok
    })
    await this.write(() =>
      this.repo.upsertMany(
        ctx.key,
        valid.map((e) => ({
          contextHash: e.hashed.hash,
          sourceText: e.hashed.unit.payload,
          translatedText: e.translated
        }))
      )
    )
    return { written: valid.length, rejected }
  }

  stats(): Promise<MemoryStats> {
    return this.repo.stats()
  }

  /** Removes entries unused for more than N days (or all). Rejected while a job is active. */
  async prune(scope: PruneDays | 'all'): Promise<{ deleted: number }> {
    if (this.isBusy())
      throw new AppError('MEMORY_BUSY', 'Cannot prune the job memory while a job is running')
    return this.write(() =>
      this.repo.prune(
        scope === 'all' ? 'all' : { olderThan: new Date(this.now() - scope * DAY_MS) }
      )
    )
  }

  /** For shutdown: rejects new writes and waits for in-flight ones to finish. */
  async dispose(): Promise<void> {
    this.disposed = true
    await Promise.allSettled([...this.inflight])
  }

  /**
   * Serializes writes within the process. libsql transactions acquire distinct pool connections
   * and SQLite lock waits block the thread, so concurrent writes (parallel lanes or jobs) would
   * cause SQLITE_BUSY or stall the main process.
   */
  private write<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.writes.then(fn, fn)
    this.writes = p.catch(() => undefined)
    return this.track(p)
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.inflight.add(p)
    void p.finally(() => this.inflight.delete(p)).catch(() => undefined)
    return p
  }
}
