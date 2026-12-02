import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../main/events/event-bus'
import { EventStreams } from './event-stream'

class FakeResponse extends EventEmitter {
  chunks: string[] = []
  ended = false
  writeHead = vi.fn()
  write(chunk: string): boolean {
    this.chunks.push(chunk)
    return true
  }
  end(): void {
    this.ended = true
  }
}

const open = (
  streams: EventStreams,
  channels: Parameters<EventStreams['attach']>[1]
): FakeResponse => {
  const res = new FakeResponse()
  streams.attach(res as unknown as ServerResponse, channels)
  return res
}

describe('EventStreams', () => {
  it('forwards bus events as SSE frames, filtered by channel', () => {
    const bus = createEventBus()
    const streams = new EventStreams(bus)
    const all = open(streams, null)
    const jobsOnly = open(streams, new Set(['jobs:progress'] as const))
    expect(all.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ 'content-type': 'text/event-stream; charset=utf-8' })
    )

    bus.emit('sidecars:changed', null)
    bus.emit('jobs:progress', { id: 'j1', status: 'running', progress: {} } as never)

    expect(all.chunks.slice(1)).toEqual([
      'event: sidecars:changed\ndata: null\n\n',
      'event: jobs:progress\ndata: {"id":"j1","status":"running","progress":{}}\n\n'
    ])
    expect(jobsOnly.chunks.slice(1)).toEqual([all.chunks[2]])
  })

  it('unsubscribes when the client goes away and ends every stream on closeAll', () => {
    const bus = createEventBus()
    const streams = new EventStreams(bus)
    const gone = open(streams, null)
    const kept = open(streams, null)
    gone.emit('close')
    expect(streams.size).toBe(1)
    bus.emit('sidecars:changed', null)
    expect(gone.chunks).toHaveLength(1)
    streams.closeAll()
    expect(kept.ended).toBe(true)
    expect(streams.size).toBe(0)
  })

  it('sends a heartbeat comment', () => {
    vi.useFakeTimers()
    try {
      const streams = new EventStreams(createEventBus(), 1000)
      const res = open(streams, null)
      vi.advanceTimersByTime(2100)
      expect(res.chunks.filter((c) => c === ': ping\n\n')).toHaveLength(2)
      streams.closeAll()
    } finally {
      vi.useRealTimers()
    }
  })
})
