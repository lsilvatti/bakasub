import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from './event-bus'

describe('event bus', () => {
  it('delivers each event to every subscriber until it unsubscribes', () => {
    const bus = createEventBus()
    const a = vi.fn()
    const b = vi.fn()
    const offA = bus.subscribe(a)
    bus.subscribe(b)
    bus.emit('sidecars:changed', null)
    offA()
    bus.emit('logs:entry', [])
    expect(a).toHaveBeenCalledTimes(1)
    expect(a).toHaveBeenCalledWith({ channel: 'sidecars:changed', payload: null })
    expect(b).toHaveBeenCalledTimes(2)
    expect(b).toHaveBeenLastCalledWith({ channel: 'logs:entry', payload: [] })
  })

  it('a failing subscriber neither breaks the emitter nor the other subscribers', () => {
    const onListenerError = vi.fn()
    const bus = createEventBus({ onListenerError })
    const boom = new Error('boom')
    const after = vi.fn()
    bus.subscribe(() => {
      throw boom
    })
    bus.subscribe(after)
    expect(() => bus.emit('sidecars:changed', null)).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
    expect(onListenerError).toHaveBeenCalledWith(boom, 'sidecars:changed')
  })

  it('emits nothing with no subscriber', () => {
    expect(() => createEventBus().emit('sidecars:changed', null)).not.toThrow()
  })
})
