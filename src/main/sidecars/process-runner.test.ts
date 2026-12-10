import { describe, expect, it, vi } from 'vitest'
import { ProcessRunner } from './process-runner'

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const node = process.execPath
const script = (code: string): string[] => ['-e', code]

describe('ProcessRunner', () => {
  it('captures stdout/stderr and the exit code', async () => {
    const r = await new ProcessRunner(log).run(
      node,
      script('process.stdout.write("ok"); process.stderr.write("err"); process.exit(1)')
    )
    expect(r).toEqual({ code: 1, stdout: 'ok', stderr: 'err' })
  })

  it('onStdoutLine: emits complete lines even when split across chunks or using CRLF', async () => {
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

  it('aborts the process and rejects with CANCELLED', async () => {
    const ac = new AbortController()
    const p = new ProcessRunner(log).run(node, script('setInterval(() => {}, 1000)'), {
      signal: ac.signal,
      killGraceMs: 200
    })
    setTimeout(() => ac.abort(), 50)
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  describe('stdout limit', () => {
    it('reads payloads larger than 1 MB when maxStdoutBytes allows it', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("x".repeat(3 * 1024 * 1024))'),
        { maxStdoutBytes: 16 * 1024 * 1024 }
      )
      expect(r.stdout.length).toBe(3 * 1024 * 1024)
      expect(r.stdoutTruncated).toBeUndefined()
    })

    it('sets stdoutTruncated when exceeding the limit (default 1 MB)', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("x".repeat(2 * 1024 * 1024))')
      )
      expect(r.stdoutTruncated).toBe(true)
      expect(Buffer.byteLength(r.stdout)).toBeLessThanOrEqual(1_000_000)
    })

    it('counts UTF-8 bytes rather than characters', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("é".repeat(600))'),
        { maxStdoutBytes: 1000 }
      )
      expect(r.stdoutTruncated).toBe(true)
    })
  })

  describe('--gui-mode (onStdoutLine)', () => {
    it('keeps only the tail instead of buffering full stdout', async () => {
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

    it('skips building the stdout log summary on exit code 0', async () => {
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
        // Only the incremental chunk split; no extra split on close.
        expect(closeSplits.length).toBe(1)
      } finally {
        split.mockRestore()
      }
      expect(info.mock.calls.at(-1)?.[0]).not.toContain('stdout:')
    })

    it('logs the tail without #GUI# lines on non-zero exit code', async () => {
      const info = vi.fn()
      await new ProcessRunner({ ...log, info }).run(
        node,
        script('process.stdout.write("#GUI#progress 5%\\nError: boom\\n"); process.exit(2)'),
        { onStdoutLine: () => undefined }
      )
      expect(info.mock.calls.at(-1)?.[0]).toContain('stdout: Error: boom')
    })

    it('captureStdout: true forces full capture even with onStdoutLine', async () => {
      const r = await new ProcessRunner(log).run(
        node,
        script('process.stdout.write("y".repeat(64 * 1024))'),
        { onStdoutLine: () => undefined, captureStdout: true }
      )
      expect(r.stdout.length).toBe(64 * 1024)
    })
  })

  describe('disposeAll', () => {
    it('returns as soon as child processes exit without waiting for graceMs', async () => {
      const runner = new ProcessRunner(log)
      const p = runner.run(node, script('setInterval(() => {}, 1000)')).catch(() => undefined)
      await new Promise((r) => setTimeout(r, 100))
      const t0 = Date.now()
      await runner.disposeAll(5000)
      expect(Date.now() - t0).toBeLessThan(2000)
      await p
    })

    // Windows lacks POSIX signals: child.kill('SIGTERM') terminates immediately via TerminateProcess,
    // so the child cannot ignore the signal.
    it.skipIf(process.platform === 'win32')(
      'sends SIGKILL after graceMs to processes ignoring SIGTERM',
      async () => {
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
      }
    )

    it('returns immediately when no child processes are running', async () => {
      const t0 = Date.now()
      await new ProcessRunner(log).disposeAll(5000)
      expect(Date.now() - t0).toBeLessThan(50)
    })
  })
})
