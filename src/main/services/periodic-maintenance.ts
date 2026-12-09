/** Uma limpeza independente: falhar não impede as outras. */
export interface MaintenanceTask {
  readonly name: string
  run(): Promise<unknown>
}

export interface PeriodicMaintenanceOptions {
  readonly tasks: readonly MaintenanceTask[]
  /** Fila ocupada: a rodada é adiada para `retryMs` (nunca disputa disco/banco com um job). */
  readonly isBusy: () => boolean
  /** Primeira rodada após `start()`: o boot já fez a sua coleta, não precisa ser imediata. */
  readonly firstDelayMs: number
  /** Entre rodadas concluídas. */
  readonly intervalMs: number
  /** Nova tentativa depois de uma rodada adiada por fila ocupada. */
  readonly retryMs: number
  readonly log: {
    info(m: string): void
    warn(m: string, e?: unknown): void
  }
}

/**
 * Limpeza periódica para processos de vida longa (servidor headless): roda as tarefas em
 * sequência, só com a fila ociosa. Um único timer `unref()` por vez: não segura o event loop
 * nem atrasa o shutdown; `dispose()` cancela o próximo disparo e espera a rodada em curso, para
 * o banco não fechar no meio de um DELETE.
 */
export class PeriodicMaintenance {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private disposed = false

  constructor(private readonly o: PeriodicMaintenanceOptions) {}

  start(): void {
    if (this.disposed || this.timer || this.running) return
    this.schedule(this.o.firstDelayMs)
  }

  /**
   * Uma rodada agora. `false` = não rodou (fila ocupada, outra rodada em curso ou encerrado).
   * Exposta para testes; o timer chama a mesma coisa.
   */
  async runOnce(): Promise<boolean> {
    if (this.disposed || this.running || this.o.isBusy()) return false
    this.running = this.runTasks()
    try {
      await this.running
    } finally {
      this.running = null
    }
    return true
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.running
  }

  private schedule(ms: number): void {
    if (this.disposed) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.runOnce().then((ran) => this.schedule(ran ? this.o.intervalMs : this.o.retryMs))
    }, ms)
    this.timer.unref()
  }

  private async runTasks(): Promise<void> {
    for (const task of this.o.tasks) {
      if (this.disposed) return
      try {
        const out = await task.run()
        this.o.log.info(
          `maintenance: ${task.name} done${typeof out === 'number' ? ` (${out} removed)` : ''}`
        )
      } catch (err) {
        this.o.log.warn(`maintenance: ${task.name} failed`, err)
      }
    }
  }
}
