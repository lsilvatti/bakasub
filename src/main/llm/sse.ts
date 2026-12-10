/** Parsed Server-Sent Events message (unknown fields are ignored). */
export interface SseEvent {
  readonly data: string
  readonly event?: string
  readonly id?: string
}

/**
 * Incremental WHATWG SSE decoder: accepts arbitrarily chunked byte streams, including splits
 * mid-UTF-8 character or between `\r` and `\n`. Comments (`:`, e.g. keep-alive
 * ": OPENROUTER PROCESSING") are ignored, blocks without `data` are not dispatched, and a
 * trailing block without a blank line is discarded (matching browser behavior).
 */
export class SseDecoder {
  private readonly text = new TextDecoder('utf-8')
  private buf = ''
  /** Last processed char was `\r`, so an immediate `\n` belongs to the same line break. */
  private pendingCr = false
  private started = false
  private data: string[] = []
  private event: string | undefined
  private id: string | undefined

  push(chunk: Uint8Array): SseEvent[] {
    return this.feed(this.text.decode(chunk, { stream: true }))
  }

  end(): SseEvent[] {
    // Trailing data without a line terminator is never dispatched.
    const out = this.feed(this.text.decode())
    this.buf = ''
    return out
  }

  private feed(s: string): SseEvent[] {
    if (!this.started && s.length > 0) {
      this.started = true
      if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)
    }
    if (this.pendingCr && s.startsWith('\n')) s = s.slice(1)
    this.pendingCr = false

    const out: SseEvent[] = []
    this.buf += s
    let start = 0
    for (let i = 0; i < this.buf.length; i++) {
      const c = this.buf.charCodeAt(i)
      if (c !== 10 && c !== 13) continue
      this.line(this.buf.slice(start, i), out)
      if (c === 13) {
        if (i + 1 < this.buf.length) {
          if (this.buf.charCodeAt(i + 1) === 10) i++
        } else this.pendingCr = true
      }
      start = i + 1
    }
    this.buf = this.buf.slice(start)
    return out
  }

  private line(line: string, out: SseEvent[]): void {
    if (line === '') {
      if (this.data.length > 0) {
        out.push({
          data: this.data.join('\n'),
          ...(this.event !== undefined ? { event: this.event } : {}),
          ...(this.id !== undefined ? { id: this.id } : {})
        })
      }
      this.data = []
      this.event = undefined
      this.id = undefined
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') this.data.push(value)
    else if (field === 'event') this.event = value
    else if (field === 'id') this.id = value
  }
}

/** Yields SSE events from an HTTP body. `onBytes` runs on each chunk (drives inactivity timeout). */
export async function* readSse(
  body: AsyncIterable<Uint8Array>,
  onBytes?: () => void
): AsyncGenerator<SseEvent> {
  const decoder = new SseDecoder()
  for await (const chunk of body) {
    onBytes?.()
    yield* decoder.push(chunk)
  }
  yield* decoder.end()
}
