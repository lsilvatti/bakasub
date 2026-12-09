import { z } from 'zod'
import { AppError } from '../errors'
import type { OpenSubtitlesAuth, OpenSubtitlesClient } from './opensubtitles-client'
import { SharedFlight } from './shared-flight'

const Stored = z.object({ username: z.string().min(1), password: z.string().min(1) })
export type OpenSubtitlesLogin = z.infer<typeof Stored>

export interface RunOptions {
  readonly signal?: AbortSignal
  /**
   * A conta é opcional para esta chamada (busca): se o login da conta salva falha (senha
   * trocada, 503, rede), a chamada segue anônima e este callback recebe o erro do login, para a
   * UI avisar que a conta não entrou. Sem ele, a falha do login derruba a chamada.
   * `CANCELLED` e `OPENSUBTITLES_KEY_MISSING` nunca caem para anônimo: a chamada anônima
   * falharia igual.
   */
  readonly optionalAuth?: (err: AppError) => void
}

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
 *
 * O re-login em segundo plano é um só por geração (`SharedFlight`): cada chamador espera com o
 * seu próprio `signal`, e o `/login` só é abortado quando todos desistiram.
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

  /** Token atual (ou novo login); com `optionalAuth`, uma falha do login vira chamada anônima. */
  private async authFor(o: RunOptions): Promise<OpenSubtitlesAuth | null> {
    try {
      return await this.current(o.signal)
    } catch (err) {
      // Só erros conhecidos do login caem para anônimo; um erro inesperado (bug, cofre) sobe.
      if (!o.optionalAuth || o.signal?.aborted || !(err instanceof AppError)) throw err
      if (err.code === 'CANCELLED' || err.code === 'OPENSUBTITLES_KEY_MISSING') throw err
      o.optionalAuth(err)
      return null
    }
  }

  /** Invalida o token e todo login em andamento. */
  private next(): number {
    this.auth = null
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
    const gen = this.generation
    return this.relogins.run(gen, (own) => this.relogin(gen, own), signal)
  }

  /** `signal` é o da tarefa compartilhada, nunca o de um chamador. */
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
