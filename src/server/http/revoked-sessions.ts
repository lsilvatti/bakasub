import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'

/** File name inside the config directory (`/config` in the container, next to `auth.json`). */
export const REVOKED_SESSIONS_FILE = 'revoked-sessions.json'

/** Signed-out sessions remembered at most; past this, the ones expiring first are forgotten. */
export const MAX_REVOKED = 4096

const fileSchema = z.object({
  version: z.literal(1),
  /** Session nonce → epoch ms until which it is refused. */
  revoked: z.record(z.string().min(1).max(256), z.number().int().nonnegative())
})

/**
 * Session nonces signed out one browser at a time (`POST /api/auth/logout`), each refused until
 * every copy of its cookie has expired. Kept in memory for the synchronous cookie check and, when
 * opened on a file, written to it (mode 600, temp file + rename) before sign-out answers, so a
 * restart does not bring a signed-out cookie back. Expired entries are dropped on load and on
 * every sign-out, so the file stays bounded by the cookie lifetime and `MAX_REVOKED`.
 */
export class RevokedSessions {
  private readonly entries: Map<string, number>
  private writing: Promise<void> = Promise.resolve()

  private constructor(
    private readonly file: string | null,
    entries: Iterable<[string, number]> = []
  ) {
    this.entries = new Map(entries)
  }

  /** Not saved anywhere: forgotten on restart (desktop and tests). */
  static memory(): RevokedSessions {
    return new RevokedSessions(null)
  }

  /**
   * Reads `file` (missing = none revoked). `unreadable` means the file existed but could not be
   * read or parsed: the caller must then refuse every older session (fail closed), since the
   * signed-out ones are unknown.
   */
  static async open(
    file: string,
    now: number = Date.now()
  ): Promise<{ store: RevokedSessions; unreadable: boolean }> {
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (err) {
      const missing = (err as NodeJS.ErrnoException).code === 'ENOENT'
      return { store: new RevokedSessions(file), unreadable: !missing }
    }
    const parsed = fileSchema.safeParse(safeJson(text))
    if (!parsed.success) return { store: new RevokedSessions(file), unreadable: true }
    const live = Object.entries(parsed.data.revoked)
      .filter(([, until]) => until > now)
      .sort((a, b) => a[1] - b[1])
      .slice(-MAX_REVOKED)
    return { store: new RevokedSessions(file, live), unreadable: false }
  }

  has(nonce: string, now: number): boolean {
    const until = this.entries.get(nonce)
    return until !== undefined && until > now
  }

  /** Refuses `nonce` until `until` (epoch ms); resolves once saved. */
  add(nonce: string, until: number, now: number): Promise<void> {
    for (const [key, at] of this.entries) if (at <= now) this.entries.delete(key)
    this.entries.delete(nonce)
    while (this.entries.size >= MAX_REVOKED) {
      let soonest: string | undefined
      let soonestAt = Infinity
      for (const [key, at] of this.entries)
        if (at < soonestAt) {
          soonest = key
          soonestAt = at
        }
      if (soonest === undefined) break
      this.entries.delete(soonest)
    }
    this.entries.set(nonce, until)
    return this.flush()
  }

  get size(): number {
    return this.entries.size
  }

  /** Saves the entries. Writes are chained: each one saves the latest entries, never an older snapshot. */
  flush(): Promise<void> {
    const file = this.file
    if (!file) return Promise.resolve()
    const next = this.writing.catch(() => undefined).then(() => this.write(file))
    this.writing = next
    return next
  }

  private async write(file: string): Promise<void> {
    const data = { version: 1 as const, revoked: Object.fromEntries(this.entries) }
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    await writeFile(tmp, `${JSON.stringify(data)}\n`, { encoding: 'utf8', mode: 0o600 })
    await chmod(tmp, 0o600)
    await rename(tmp, file)
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
