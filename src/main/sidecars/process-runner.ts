import { spawn, type ChildProcess } from 'node:child_process'
import { basename } from 'node:path'
import { AppError } from '../errors'
import type { Log } from './types'

export interface RunOptions {
  cwd?: string
  env?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
  /** Janela entre SIGTERM e SIGKILL. */
  killGraceMs?: number
  /** Cada linha completa de stdout (sem EOL), ex.: `#GUI#progress 42%` do mkvtoolnix. */
  onStdoutLine?: (line: string) => void
  /**
   * Acumula o stdout integral em `RunResult.stdout`. Padrão: `true`, exceto quando
   * `onStdoutLine` consome o stream (`--gui-mode`): aí só a cauda (~8 KB) é mantida,
   * para diagnóstico no log de falha.
   */
  captureStdout?: boolean
  /** Teto em bytes UTF-8 do stdout capturado. Padrão 1 MB; acima disso `stdoutTruncated`. */
  maxStdoutBytes?: number
}

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  /** `true` quando o stdout passou de `maxStdoutBytes` e foi cortado. */
  stdoutTruncated?: boolean
}

const DEFAULT_STDOUT_CAP = 1_000_000
const STDERR_CAP = 1_000_000
/** Cauda de stdout guardada quando a captura integral está desligada. */
const STDOUT_TAIL = 8 * 1024
const EOL = /\r\n|\r|\n/

/**
 * Único ponto de spawn de CLIs externos: captura stderr no log, aplica timeout/abort
 * (SIGTERM -> SIGKILL) e rastreia filhos vivos para descarte no shutdown.
 */
export class ProcessRunner {
  private readonly live = new Set<ChildProcess>()

  constructor(private readonly log: Log) {}

  run(command: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      if (opts.signal?.aborted) return reject(new AppError('CANCELLED', 'Operação cancelada'))

      const name = basename(command)
      const startedAt = Date.now()
      this.log.info(`${name} start: ${args.join(' ').slice(0, 500)}`)
      const child = spawn(command, args, {
        cwd: opts.cwd,
        env: { ...process.env, ...opts.env },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      this.live.add(child)

      const capture = opts.captureStdout ?? !opts.onStdoutLine
      const maxStdout = opts.maxStdoutBytes ?? DEFAULT_STDOUT_CAP
      let stdout = ''
      let stdoutBytes = 0
      let stdoutTruncated = false
      let stderr = ''
      let timedOut = false
      let aborted = false
      let killTimer: NodeJS.Timeout | undefined
      let pendingLine = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        if (capture) {
          if (!stdoutTruncated) {
            const bytes = Buffer.byteLength(d, 'utf8')
            if (stdoutBytes + bytes > maxStdout) stdoutTruncated = true
            else {
              stdout += d
              stdoutBytes += bytes
            }
          }
        } else {
          stdout += d
          if (stdout.length > STDOUT_TAIL * 2) stdout = stdout.slice(-STDOUT_TAIL)
        }
        if (!opts.onStdoutLine) return
        const parts = (pendingLine + d).split(EOL)
        pendingLine = parts.pop() ?? ''
        for (const l of parts) opts.onStdoutLine(l)
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (d: string) => {
        if (stderr.length < STDERR_CAP) stderr += d
      })

      const terminate = (): void => {
        if (child.exitCode !== null || child.signalCode !== null) return
        child.kill('SIGTERM')
        killTimer = setTimeout(() => child.kill('SIGKILL'), opts.killGraceMs ?? 3000)
      }
      const onAbort = (): void => {
        aborted = true
        terminate()
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      const timeout = opts.timeoutMs
        ? setTimeout(() => {
            timedOut = true
            terminate()
          }, opts.timeoutMs)
        : undefined

      const cleanup = (): void => {
        clearTimeout(timeout)
        clearTimeout(killTimer)
        opts.signal?.removeEventListener('abort', onAbort)
        this.live.delete(child)
      }

      child.once('error', (err) => {
        cleanup()
        reject(err)
      })
      child.once('close', (code) => {
        cleanup()
        if (pendingLine && opts.onStdoutLine) opts.onStdoutLine(pendingLine)
        if (!capture && stdout.length > STDOUT_TAIL) stdout = stdout.slice(-STDOUT_TAIL)
        const plain =
          code !== 0
            ? stdout
                .split(EOL)
                .filter((l) => l.trim() && !l.startsWith('#GUI#'))
                .join(' | ')
                .slice(0, 1000)
            : ''
        if (stdoutTruncated) this.log.warn(`${name} stdout truncado em ${maxStdout} bytes`)
        this.log.info(
          `${name} exit code=${code} ms=${Date.now() - startedAt}${aborted ? ' aborted' : ''}${timedOut ? ' timeout' : ''}${plain ? ` stdout: ${plain}` : ''}`
        )
        if (stderr.trim() && code !== 0) {
          this.log.warn(`${name} stderr: ${stderr.trim().slice(0, 2000)}`)
        }
        if (aborted) return reject(new AppError('CANCELLED', 'Operação cancelada'))
        if (timedOut) return reject(new AppError('PROCESS_TIMEOUT', `${name} excedeu o timeout`))
        resolve(
          stdoutTruncated ? { code, stdout, stderr, stdoutTruncated } : { code, stdout, stderr }
        )
      })
    })
  }

  /**
   * Encerra todos os filhos vivos: SIGTERM, espera o `close` de todos (ou `graceMs`, o que
   * vier primeiro) e manda SIGKILL a quem sobrou. Registrar no ShutdownCoordinator.
   */
  async disposeAll(graceMs = 2000): Promise<void> {
    const children = [...this.live]
    if (!children.length) return
    const closed = Promise.all(
      children.map(
        (c) =>
          new Promise<void>((r) => {
            if (!this.live.has(c)) return r()
            c.once('close', () => r())
            c.once('error', () => r())
          })
      )
    )
    for (const c of children) c.kill('SIGTERM')
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      closed,
      new Promise<void>((r) => {
        timer = setTimeout(r, graceMs)
      })
    ])
    clearTimeout(timer)
    for (const c of children) {
      if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL')
    }
  }
}
