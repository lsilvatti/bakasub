import type { InvokeChannel } from '../../shared/ipc-contract'
import type { AnyOperation, Operation } from './operation'

/** Every operation by channel. Transports iterate it; nothing registers outside it. */
export class OperationRegistry {
  private readonly byChannel = new Map<InvokeChannel, AnyOperation>()

  constructor(operations: readonly AnyOperation[]) {
    for (const op of operations) {
      if (this.byChannel.has(op.channel)) throw new Error(`duplicate operation: ${op.channel}`)
      this.byChannel.set(op.channel, op)
    }
  }

  get<C extends InvokeChannel>(channel: C): Operation<C> | undefined {
    return this.byChannel.get(channel) as Operation<C> | undefined
  }

  /** Lookup by an untyped name (a URL segment): `undefined` when no such operation exists. */
  find(channel: string): AnyOperation | undefined {
    return this.byChannel.get(channel as InvokeChannel)
  }

  has(channel: string): channel is InvokeChannel {
    return this.byChannel.has(channel as InvokeChannel)
  }

  list(): AnyOperation[] {
    return [...this.byChannel.values()]
  }
}
