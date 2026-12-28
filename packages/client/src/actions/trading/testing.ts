import {
  RpcError,
  ServerStreamingCall,
  RpcOutputStreamController,
} from '@protobuf-ts/runtime-rpc'
import { createTestChain } from '../testing.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { RpcHandler } from '../testing.js'
import type { Subscription } from '../../types/subscription.js'
import type { SigningClientContext } from '../../types/index.js'

type StreamConnection = {
  readonly method: string
  readonly request: any
  readonly isClosed: () => boolean
  send(...frames: object[]): void
  fail(code: string): void
  end(): void
}

type StreamScript = (connection: StreamConnection) => void

export const createStreamingChain = (
  handlers: Record<string, RpcHandler>,
  scripts: readonly StreamScript[] = [],
) => {
  const chain = createTestChain(handlers)
  const connections: StreamConnection[] = []
  const internals = chain.reader[CLIENT_INTERNAL]

  const indexer: RpcTransport = {
    ...internals.transports.indexer,
    serverStreaming: (method, input, options) => {
      const responses = new RpcOutputStreamController<any>()
      const request = method.I.fromBinary(method.I.toBinary(input))
      const connection: StreamConnection = {
        method: method.name,
        request,
        isClosed: () => options.abort?.aborted ?? false,
        end: () => responses.notifyComplete(),
        fail: (code) =>
          responses.notifyError(new RpcError(`${code} failure`, code)),
        send: (...frames) =>
          frames.forEach((frame) =>
            responses.notifyMessage(
              method.O.fromBinary(method.O.toBinary(method.O.create(frame))),
            ),
          ),
      }

      chain.calls.push({ method: method.name, request })
      connections.push(connection)
      scripts[connections.length - 1]?.(connection)

      return new ServerStreamingCall(
        method,
        {},
        input,
        Promise.resolve({}),
        responses,
        Promise.resolve({ code: 'OK', detail: '' }),
        Promise.resolve({}),
      )
    },
  }
  const transports = { ...internals.transports, indexer }

  return {
    ...chain,
    connections,
    reader: { [CLIENT_INTERNAL]: { ...internals, transports } },
    connect: (): SigningClientContext => ({
      [CLIENT_INTERNAL]: {
        ...chain.connect()[CLIENT_INTERNAL],
        transports,
      },
    }),
  }
}

export const take = async <T>(
  subscription: Subscription<T>,
  count: number,
): Promise<T[]> => {
  const items: T[] = []

  for await (const item of subscription) {
    items.push(item)

    if (items.length === count) {
      break
    }
  }

  return items
}
