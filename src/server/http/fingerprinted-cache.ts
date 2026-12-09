export interface FingerprintedCacheOptions<T> {
  /** Cheap probe of the source; a different value means the cached snapshot is stale. */
  readonly fingerprint: () => Promise<string>
  /** Expensive read that builds the snapshot. */
  readonly compute: () => Promise<T>
}

/**
 * In-memory snapshot of an expensive read, reused while the source's fingerprint is unchanged and
 * no `invalidate()` arrived. Concurrent readers of the same state share one `compute()`.
 *
 * A snapshot computed while an invalidation landed is returned to its caller but never stored, and
 * the fingerprint is read before `compute()`: a write racing the read leaves a fingerprint that no
 * longer matches, so the next read recomputes instead of serving the stale snapshot.
 */
export class FingerprintedCache<T> {
  private generation = 0
  private entry: { fingerprint: string; generation: number; value: T } | null = null
  private inflight: { fingerprint: string; generation: number; promise: Promise<T> } | null = null

  constructor(private readonly o: FingerprintedCacheOptions<T>) {}

  invalidate(): void {
    this.generation++
    this.entry = null
  }

  async get(): Promise<T> {
    const fingerprint = await this.o.fingerprint()
    // Read after the probe: an invalidation during it only makes this read recompute.
    const generation = this.generation

    const entry = this.entry
    if (entry && entry.fingerprint === fingerprint && entry.generation === generation) {
      return entry.value
    }
    const inflight = this.inflight
    if (inflight && inflight.fingerprint === fingerprint && inflight.generation === generation) {
      return inflight.promise
    }

    const promise = this.o.compute().then((value) => {
      if (this.generation === generation) this.entry = { fingerprint, generation, value }
      return value
    })
    const current = { fingerprint, generation, promise }
    this.inflight = current
    const clear = (): void => {
      if (this.inflight === current) this.inflight = null
    }
    promise.then(clear, clear)
    return promise
  }
}
