import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../main/events/event-bus'
import { EventStreams } from './event-stream'

class FakeResponse extends EventEmitter {
  chunks: string[] = []
  ended = false
  destroyed = false
  writableEnded = false
  /** Bytes the fake socket pretends it could not send yet. */
  writableLength = 0
  /** Unsent bytes each write adds (a client that stopped reading). */
  stalled = 0
  writeHead = vi.fn()
  write(chunk: string): boolean {
    this.chunks.push(chunk)
    this.writableLength += this.stalled
    return true
  }
  end(): void {
    this.ended = true
    this.writableEnded = true
  }
  destroy(): void {
    this.destroyed = true
  }
}

const open = (
  streams: EventStreams,
  channels: Parameters<EventStreams['attach']>[1],
  o?: Parameters<EventStreams['attach']>[2],
  res = new FakeResponse()
): FakeResponse => {
  streams.attach(res as unknown as ServerResponse, channels, o)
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

  it('calls onIdle when the last stream closes, cleanly or by socket error', () => {
    const onIdle = vi.fn()
    const streams = new EventStreams(createEventBus(), 15_000, {}, undefined, onIdle)
    const a = open(streams, null)
    const b = open(streams, null)
    a.emit('close')
    expect(onIdle).not.toHaveBeenCalled()
    b.emit('error', new Error('ECONNRESET'))
    expect(onIdle).toHaveBeenCalledTimes(1)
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

  it('refuses streams past the global and per-client caps, and frees the slot on close', () => {
    const streams = new EventStreams(createEventBus(), 1000, { maxStreams: 3, maxPerClient: 2 })
    const a1 = open(streams, null, { client: 'a' })
    open(streams, null, { client: 'a' })
    expect(streams.refusal('a')).toBe('client')
    expect(streams.refusal('b')).toBeNull()
    open(streams, null, { client: 'b' })
    expect(streams.refusal('c')).toBe('global')
    a1.emit('close')
    expect(streams.refusal('a')).toBeNull()
    expect(streams.refusal('c')).toBeNull()
    streams.closeAll()
  })

  it('drops a client whose unsent buffer passes the limit', () => {
    const bus = createEventBus()
    const streams = new EventStreams(bus, 1000, { maxBufferedBytes: 100 })
    const slow = new FakeResponse()
    slow.stalled = 60
    open(streams, null, { client: 'a' }, slow)
    const fast = open(streams, null, { client: 'b' })
    bus.emit('sidecars:changed', null)
    expect(slow.destroyed).toBe(true)
    expect(streams.size).toBe(1)
    bus.emit('sidecars:changed', null)
    expect(slow.chunks).toHaveLength(2)
    expect(fast.chunks).toHaveLength(3)
    streams.closeAll()
  })

  it('closes the stream on a socket error', () => {
    const streams = new EventStreams(createEventBus())
    const res = open(streams, null)
    res.emit('error', new Error('ECONNRESET'))
    expect([res.destroyed, streams.size]).toEqual([true, 0])
  })

  it('passes headers already on the reply, such as a renewed cookie', () => {
    const streams = new EventStreams(createEventBus())
    const res = open(streams, null, { client: 'a', headers: { 'set-cookie': ['s=1'] } })
    expect(res.writeHead).toHaveBeenCalledWith(
      200,
      expect.objectContaining({ 'set-cookie': ['s=1'], 'content-type': expect.any(String) })
    )
    streams.closeAll()
  })

  it('ends streams no longer allowed on revalidate and on the heartbeat', () => {
    vi.useFakeTimers()
    try {
      const streams = new EventStreams(createEventBus(), 1000)
      let revokedNow = false
      let expired = false
      const revoked = open(streams, null, { client: 'a', allowed: () => !revokedNow })
      const expiring = open(streams, null, { client: 'a', allowed: () => !expired })
      revokedNow = true
      streams.revalidate()
      expect([revoked.ended, expiring.ended]).toEqual([true, false])
      expired = true
      vi.advanceTimersByTime(1100)
      expect(expiring.ended).toBe(true)
      expect(streams.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
