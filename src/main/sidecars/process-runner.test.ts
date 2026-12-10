import { describe, expect, it, vi } from 'vitest'
import { ProcessRunner } from './process-runner'

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const node = process.execPath
const script = (code: string): string[] => ['-e', code]

describe('ProcessRunner', () => {
  it('captura stdout/stderr e o código de saída', async () => {
    const r = await new ProcessRunner(log).run(
      node,
      script('process.stdout.write("ok"); process.stderr.write("err"); process.exit(1)')
    )
    expect(r).toEqual({ code: 1, stdout: 'ok', stderr: 'err' })
  })

  it('onStdoutLine: linhas completas, mesmo quebradas entre chunks e com CRLF', async () => {
    const lines: string[] = []
    await new ProcessRunner(log).run(
      node,
      script(
        'process.stdout.write("#GUI#progress 1"); setTimeout(() => { process.stdout.write("0%\\r\\n#GUI#warning x\\nfim") }, 20)'
      ),
      { onStdoutLine: (l) => lines.push(l) }
    )
    expect(lines).toEqual(['#GUI#progress 10%', '#GUI#warning x', 'fim'])
  })

  it('abort encerra o processo e rejeita com CANCELLED', async () => {
    const ac = new AbortController()
    const p = new ProcessRunner(log).run(node, script('setInterval(() => {}, 1000)'), {
      signal: ac.signal,
      killGraceMs: 200
    })
    setTimeout(() => ac.abort(), 50)
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  describe('limite de stdout', () => {
    it('lê payload acima de 1 MB quando maxStdoutBytes permite', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("x".repeat(3 * 1024 * 1024))'),
        { maxStdoutBytes: 16 * 1024 * 1024 }
      )
      expect(r.stdout.length).toBe(3 * 1024 * 1024)
      expect(r.stdoutTruncated).toBeUndefined()
    })

    it('marca stdoutTruncated ao passar do teto (padrão 1 MB)', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("x".repeat(2 * 1024 * 1024))')
      )
      expect(r.stdoutTruncated).toBe(true)
      expect(Buffer.byteLength(r.stdout)).toBeLessThanOrEqual(1_000_000)
    })

    it('conta bytes UTF-8, não caracteres', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("é".repeat(600))'),
        { maxStdoutBytes: 1000 }
      )
      expect(r.stdoutTruncated).toBe(true)
    })
  })

  describe('--gui-mode (onStdoutLine)', () => {
    it('não acumula o stdout integral: só a cauda', async () => {
      let count = 0
      const r = await new ProcessRunner(log).run(
        node,
        script(
          'for (let i = 0; i < 50000; i++) process.stdout.write("#GUI#progress " + (i % 100) + "%\\n")'
        ),
        { onStdoutLine: () => count++ }
      )
      expect(count).toBe(50000)
      expect(r.stdout.length).toBeLessThanOrEqual(8 * 1024)
      expect(r.stdoutTruncated).toBeUndefined()
    })

    it('code 0 não monta o resumo de stdout para o log', async () => {
      const info = vi.fn()
      const split = vi.spyOn(String.prototype, 'split')
      try {
        await new ProcessRunner({ ...log, info }).run(
          node,
          script('process.stdout.write("Progress: done\\n")'),
          { onStdoutLine: () => undefined }
        )
        const closeSplits = split.mock.calls.filter(
          ([sep]) => sep instanceof RegExp && sep.source === '\\r\\n|\\r|\\n'
        )
        // só o split incremental do chunk; nenhum split extra no close
        expect(closeSplits.length).toBe(1)
      } finally {
        split.mockRestore()
      }
      expect(info.mock.calls.at(-1)?.[0]).not.toContain('stdout:')
    })

    it('code != 0 loga a cauda sem as linhas #GUI#', async () => {
      const info = vi.fn()
      await new ProcessRunner({ ...log, info }).run(
        node,
        script('process.stdout.write("#GUI#progress 5%\\nError: boom\\n"); process.exit(2)'),
        { onStdoutLine: () => undefined }
      )
      expect(info.mock.calls.at(-1)?.[0]).toContain('stdout: Error: boom')
    })

    it('captureStdout: true força captura integral mesmo com onStdoutLine', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("y".repeat(64 * 1024))'),
        { onStdoutLine: () => undefined, captureStdout: true }
      )
      expect(r.stdout.length).toBe(64 * 1024)
    })
  })

  describe('disposeAll', () => {
    it('retorna assim que os filhos fecham, sem esperar o graceMs', async () => {
      const runner = new ProcessRunner(log)
      const p = runner.run(node, script('setInterval(() => {}, 1000)')).catch(() => undefined)
      await new Promise((r) => setTimeout(r, 100))
      const t0 = Date.now()
      await runner.disposeAll(5000)
      expect(Date.now() - t0).toBeLessThan(2000)
      await p
    })

    // Windows não tem sinais POSIX: child.kill('SIGTERM') encerra o processo via TerminateProcess,
    // sem chance de o filho ignorar o sinal.
    it.skipIf(process.platform === 'win32')('manda SIGKILL a quem ignora SIGTERM após graceMs', async () => {
      const runner = new ProcessRunner(log)
      let markReady!: () => void
      const ready = new Promise<void>((r) => {
        markReady = r
      })
      const p = runner.run(
        node,
        script(
          'process.on("SIGTERM", () => {}); console.log("ready"); setInterval(() => {}, 1000)'
        ),
        {
          onStdoutLine: (line) => {
            if (line === 'ready') markReady()
          }
        }
      )
      await ready
      const t0 = Date.now()
      await runner.disposeAll(300)
      expect(Date.now() - t0).toBeGreaterThanOrEqual(290)
      const r = await p
      expect(r.code).toBeNull()
    })

    it('sem filhos vivos retorna de imediato', async () => {
      const t0 = Date.now()
      await new ProcessRunner(log).disposeAll(5000)
      expect(Date.now() - t0).toBeLessThan(50)
    })
  })
})
