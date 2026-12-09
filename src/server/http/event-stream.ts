import type { OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { BusEvent, EventBus } from '../../main/events/event-bus'
import type { ScopedLogger } from '../../main/logging/logger'
import type { EventChannel } from '../../shared/ipc-contract'

export const HEARTBEAT_MS = 15_000
/** How long a browser waits before reconnecting a dropped stream. */
const RETRY_MS = 3_000

export interface EventStreamLimits {
  /** Open streams across all clients; past it, new ones get 503. */
  maxStreams: number
  /** Open streams per client (`rateLimitKey` of its IP); past it, new ones get 429. */
  maxPerClient: number
  /**
   * Bytes a stream may hold unsent in its socket buffer. A client that stops reading would
   * otherwise make the server buffer every bus event for it forever; past this it is dropped.
   */
  maxBufferedBytes: number
}

export const DEFAULT_EVENT_STREAM_LIMITS: EventStreamLimits = {
  maxStreams: 64,
  maxPerClient: 8,
  maxBufferedBytes: 1024 * 1024
}

export interface StreamOptions {
  /** Bucket the per-client limit counts against. */
  client: string
  /** Headers already set on the reply (the sliding session `set-cookie`). */
  headers?: Readonly<Record<string, string | number | string[] | undefined>>
  /**
   * Whether the request that opened the stream is still authorised. Checked on `revalidate()`
   * (sign-out, password change) and on every heartbeat (session expiry).
   */
  allowed?: () => boolean
}

/** Why a new stream is refused: `global` (503) or `client` (429). `null` = room for it. */
export type StreamRefusal = 'global' | 'client' | null

/** One SSE frame. The data is JSON: never spans lines, so one `data:` field is enough. */
export function sseFrame(event: BusEvent): string {
  return `event: ${event.channel}\ndata: ${JSON.stringify(event.payload)}\n\n`
}

interface OpenStream {
  client: string
  allowed: () => boolean
  close: (abort?: boolean) => void
}

/**
 * The open `/api/events` connections. Each one forwards the bus events it asked for, with a
 * comment line as heartbeat so proxies do not drop an idle stream.
 *
 * - `refusal()` caps how many streams exist, overall and per client, before one is opened.
 * - A stream whose socket buffer grows past `maxBufferedBytes` (a client that stopped reading)
 *   is destroyed instead of buffering events without bound.
 * - `revalidate()` ends the streams whose session was revoked; the heartbeat runs the same check,
 *   so an expired session loses its stream within one heartbeat.
 * - `closeAll()` ends them on shutdown (an open stream would otherwise hold the server open).
 */
export class EventStreams {
  private readonly open = new Set<OpenStream>()
  private readonly perClient = new Map<string, number>()
  private readonly limits: EventStreamLimits

  constructor(
    private readonly bus: Pick<EventBus, 'subscribe'>,
    private readonly heartbeatMs = HEARTBEAT_MS,
    limits: Partial<EventStreamLimits> = {},
    private readonly log?: Pick<ScopedLogger, 'warn'>,
    /** Called when the last stream closes (clean or abrupt): nobody is left to feed. */
    private readonly onIdle?: () => void
  ) {
    this.limits = { ...DEFAULT_EVENT_STREAM_LIMITS, ...limits }
  }

  get size(): number {
    return this.open.size
  }

  refusal(client: string): StreamRefusal {
    if (this.open.size >= this.limits.maxStreams) return 'global'
    if ((this.perClient.get(client) ?? 0) >= this.limits.maxPerClient) return 'client'
    return null
  }

  attach(
    res: ServerResponse,
    channels: ReadonlySet<EventChannel> | null,
    o: StreamOptions = { client: 'unknown' }
  ): void {
    const allowed = o.allowed ?? ((): boolean => true)
    const stream: OpenStream = {
      client: o.client,
      allowed,
      close: (abort = false) => {
        if (!this.open.delete(stream)) return
        const left = (this.perClient.get(stream.client) ?? 1) - 1
        if (left > 0) this.perClient.set(stream.client, left)
        else this.perClient.delete(stream.client)
        clearInterval(heartbeat)
        unsubscribe()
        if (this.open.size === 0) this.onIdle?.()
        // A slow client would hold `end()` until its buffer drains: drop the socket instead.
        if (abort) res.destroy()
        else res.end()
      }
    }

    const send = (chunk: string): void => {
      if (res.writableEnded || res.destroyed) return stream.close(true)
      res.write(chunk)
      if (res.writableLength <= this.limits.maxBufferedBytes) return
      this.log?.warn(
        `dropped a slow event stream from ${stream.client}: ${res.writableLength} bytes unsent`
      )
      stream.close(true)
    }

    const unsubscribe = this.bus.subscribe((event) => {
      if (!channels || channels.has(event.channel)) send(sseFrame(event))
    })
    const heartbeat = setInterval(() => {
      if (!allowed()) return stream.close()
      send(': ping\n\n')
    }, this.heartbeatMs)
    heartbeat.unref()

    this.open.add(stream)
    this.perClient.set(o.client, (this.perClient.get(o.client) ?? 0) + 1)
    res.on('close', () => stream.close())
    // A write to a reset socket emits `error`; unhandled, it would crash the process.
    res.on('error', () => stream.close(true))
    // The client may have gone while the request was being handled: `close` will not fire again.
    if (res.destroyed) return stream.close(true)

    res.writeHead(200, {
      ...(o.headers as OutgoingHttpHeaders | undefined),
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // nginx buffers responses by default; events must arrive as they happen.
      'x-accel-buffering': 'no'
    })
    send(`retry: ${RETRY_MS}\n: connected\n\n`)
  }

  /** Ends every stream whose request is no longer authorised (sign-out, new password). */
  revalidate(): void {
    for (const stream of [...this.open]) if (!stream.allowed()) stream.close()
  }

  closeAll(): void {
    for (const stream of [...this.open]) stream.close()
  }
}
