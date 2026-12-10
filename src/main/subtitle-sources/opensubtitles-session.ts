import { z } from 'zod'
import { AppError } from '../errors'
import type { OpenSubtitlesAuth, OpenSubtitlesClient } from './opensubtitles-client'
import { SharedFlight } from './shared-flight'

const Stored = z.object({ username: z.string().min(1), password: z.string().min(1) })
export type OpenSubtitlesLogin = z.infer<typeof Stored>

export interface RunOptions {
  readonly signal?: AbortSignal
  /**
   * Makes account auth optional for this call (e.g. search): if saved-account login fails
   * (changed password, 503, network), the call proceeds anonymously and passes the error here
   * so the UI can warn the user. Without it, login failures abort the call.
   * `CANCELLED` and `OPENSUBTITLES_KEY_MISSING` never fall back since anonymous calls would fail too.
   */
  readonly optionalAuth?: (err: AppError) => void
}

export interface LoginStore {
  get(): Promise<string | null>
  set(value: string): Promise<void>
  delete(): Promise<void>
}

/**
 * Optional user session. `generation` increments on every `login()` and `logout()`: an in-flight
 * login finishing under a stale generation is discarded so a logout is never undone. Store writes
 * are serialized so a logout `delete` always runs after any already-started `set`.
 *
 * Background re-logins are coalesced per generation via `SharedFlight`: each caller awaits with
 * its own `signal`, and `/login` is only aborted once all callers give up.
 */
export class OpenSubtitlesSession {
  private auth: OpenSubtitlesAuth | null = null
  private readonly relogins = new SharedFlight<number, OpenSubtitlesAuth | null>()
  private generation = 0
  private writes: Promise<void> = Promise.resolve()

  constructor(
    private readonly d: {
      client: Pick<OpenSubtitlesClient, 'login'>
      store: LoginStore
      onSecret?: (secret: string) => void
    }
  ) {}

  async username(): Promise<string | null> {
    return (await this.stored())?.username ?? null
  }

  async login(username: string, password: string, signal?: AbortSignal): Promise<void> {
    const gen = this.next()
    this.d.onSecret?.(password)
    const auth = await this.d.client.login(username, password, signal)
    this.d.onSecret?.(auth.token)
    const value = JSON.stringify({ username, password } satisfies OpenSubtitlesLogin)
    await this.write(async () => {
      if (gen === this.generation) await this.d.store.set(value)
    })
    if (gen !== this.generation) throw superseded()
    this.auth = auth
  }

  async logout(): Promise<void> {
    this.next()
    await this.write(() => this.d.store.delete())
  }

  async run<T>(
    call: (auth: OpenSubtitlesAuth | undefined) => Promise<T>,
    o: RunOptions = {}
  ): Promise<T> {
    const auth = await this.authFor(o)
    try {
      return await call(auth ?? undefined)
    } catch (err) {
      if (!auth || !(err instanceof AppError) || err.code !== 'OPENSUBTITLES_AUTH') throw err
      if (this.auth === auth) this.auth = null
      return call((await this.authFor(o)) ?? undefined)
    }
  }

  /** Returns current token or logs in; with `optionalAuth`, login failures fall back to anonymous. */
  private async authFor(o: RunOptions): Promise<OpenSubtitlesAuth | null> {
    try {
      return await this.current(o.signal)
    } catch (err) {
      // Only expected login AppErrors fall back to anonymous; unexpected errors (bugs, store) propagate.
      if (!o.optionalAuth || o.signal?.aborted || !(err instanceof AppError)) throw err
      if (err.code === 'CANCELLED' || err.code === 'OPENSUBTITLES_KEY_MISSING') throw err
      o.optionalAuth(err)
      return null
    }
  }

  /** Invalidates the cached token and any in-flight login. */
  private next(): number {
    this.auth = null
    return ++this.generation
  }

  /** Serializes store writes; a failure in one does not block subsequent writes. */
  private write(op: () => Promise<void>): Promise<void> {
    const run = this.writes.then(op)
    this.writes = run.catch(() => undefined)
    return run
  }

  private async current(signal?: AbortSignal): Promise<OpenSubtitlesAuth | null> {
    if (this.auth) return this.auth
    const gen = this.generation
    return this.relogins.run(gen, (own) => this.relogin(gen, own), signal)
  }

  /** `signal` belongs to the shared flight, never to an individual caller. */
  private async relogin(gen: number, signal: AbortSignal): Promise<OpenSubtitlesAuth | null> {
    const login = await this.stored()
    if (!login || gen !== this.generation) return null
    this.d.onSecret?.(login.password)
    const auth = await this.d.client.login(login.username, login.password, signal)
    this.d.onSecret?.(auth.token)
    if (gen !== this.generation) return null
    return (this.auth = auth)
  }

  private async stored(): Promise<OpenSubtitlesLogin | null> {
    const raw = await this.d.store.get()
    if (!raw) return null
    try {
      const parsed = Stored.safeParse(JSON.parse(raw))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  }
}

function superseded(): AppError {
  return new AppError('CANCELLED', 'OpenSubtitles login superseded by a logout or a newer login')
}
