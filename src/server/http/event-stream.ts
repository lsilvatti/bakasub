import type { ServerResponse } from 'node:http'
import type { BusEvent, EventBus } from '../../main/events/event-bus'
import type { EventChannel } from '../../shared/ipc-contract'

export const HEARTBEAT_MS = 15_000
/** How long a browser waits before reconnecting a dropped stream. */
const RETRY_MS = 3_000

/** One SSE frame. The data is JSON: never spans lines, so one `data:` field is enough. */
export function sseFrame(event: BusEvent): string {
  return `event: ${event.channel}\ndata: ${JSON.stringify(event.payload)}\n\n`
}

/**
 * The open `/api/events` connections. Each one forwards the bus events it asked for, with a
 * comment line as heartbeat so proxies do not drop an idle stream. `closeAll()` ends them on
 * shutdown (an open stream would otherwise hold the server open).
 */
export class EventStreams {
  private readonly open = new Set<() => void>()

  constructor(
    private readonly bus: Pick<EventBus, 'subscribe'>,
    private readonly heartbeatMs = HEARTBEAT_MS
  ) {}

  get size(): number {
    return this.open.size
  }

  attach(res: ServerResponse, channels: ReadonlySet<EventChannel> | null): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // nginx buffers responses by default; events must arrive as they happen.
      'x-accel-buffering': 'no'
    })
    res.write(`retry: ${RETRY_MS}\n: connected\n\n`)

    const unsubscribe = this.bus.subscribe((event) => {
      if (!channels || channels.has(event.channel)) res.write(sseFrame(event))
    })
    const heartbeat = setInterval(() => res.write(': ping\n\n'), this.heartbeatMs)
    heartbeat.unref()

    const close = (): void => {
      if (!this.open.delete(close)) return
      clearInterval(heartbeat)
      unsubscribe()
      res.end()
    }
    this.open.add(close)
    res.on('close', close)
  }

  closeAll(): void {
    for (const close of [...this.open]) close()
  }
}
