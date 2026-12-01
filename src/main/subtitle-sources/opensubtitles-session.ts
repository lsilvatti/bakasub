import { z } from 'zod'
import { AppError } from '../errors'
import type { OpenSubtitlesAuth, OpenSubtitlesClient } from './opensubtitles-client'

const Stored = z.object({ username: z.string().min(1), password: z.string().min(1) })
export type OpenSubtitlesLogin = z.infer<typeof Stored>

export interface LoginStore {
  get(): Promise<string | null>
  set(value: string): Promise<void>
  delete(): Promise<void>
}

/**
 * Sessão opcional do usuário. `generation` muda a cada `login()` e `logout()`: um login em
 * andamento que termina numa geração diferente da sua descarta o resultado, para que um
 * logout nunca seja desfeito. As escritas no cofre passam por uma fila, para que o `delete`
 * de um logout sempre rode depois de um `set` já iniciado.
 */
export class OpenSubtitlesSession {
  private auth: OpenSubtitlesAuth | null = null
  private pending: Promise<OpenSubtitlesAuth | null> | null = null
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
    signal?: AbortSignal
  ): Promise<T> {
    const auth = await this.current(signal)
    try {
      return await call(auth ?? undefined)
    } catch (err) {
      if (!auth || !(err instanceof AppError) || err.code !== 'OPENSUBTITLES_AUTH') throw err
      if (this.auth === auth) this.auth = null
      return call((await this.current(signal)) ?? undefined)
    }
  }

  /** Invalida o token e todo login em andamento. */
  private next(): number {
    this.auth = null
    this.pending = null
    return ++this.generation
  }

  /** Serializa as escritas no cofre; a falha de uma não bloqueia as seguintes. */
  private write(op: () => Promise<void>): Promise<void> {
    const run = this.writes.then(op)
    this.writes = run.catch(() => undefined)
    return run
  }

  private async current(signal?: AbortSignal): Promise<OpenSubtitlesAuth | null> {
    if (this.auth) return this.auth
    if (!this.pending) {
      const p = this.relogin(this.generation, signal).finally(() => {
        if (this.pending === p) this.pending = null
      })
      this.pending = p
    }
    return this.pending
  }

  private async relogin(gen: number, signal?: AbortSignal): Promise<OpenSubtitlesAuth | null> {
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
