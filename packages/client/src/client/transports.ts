import { createGrpcTransport } from '../transport/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { RequestHeaders } from '../transport/index.js'
import type { NetworkConfig, ClientTransports } from '../types/index.js'

type TransportOptions = {
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: RequestHeaders
  readonly timeout?: number
  readonly transports?: Partial<ClientTransports>
}

export type UrlTransports = (url: string) => RpcTransport

export const createTransports = (
  { endpoints }: NetworkConfig,
  { fetch, headers, timeout, transports: custom = {} }: TransportOptions,
): ClientTransports => {
  const created: { -readonly [Name in keyof ClientTransports]?: RpcTransport } =
    {}
  const create = (url: string): RpcTransport =>
    createGrpcTransport(url, { fetch, headers, timeout })

  return {
    get grpc() {
      return (created.grpc ??= custom.grpc ?? create(endpoints.grpc))
    },
    get indexer() {
      return (created.indexer ??= custom.indexer ?? create(endpoints.indexer))
    },
    get web3Gateway() {
      return (created.web3Gateway ??=
        custom.web3Gateway ??
        (endpoints.web3Gateway ? create(endpoints.web3Gateway) : undefined))
    },
    get broadcast() {
      return (created.broadcast ??=
        custom.broadcast ??
        (endpoints.broadcast ? create(endpoints.broadcast) : undefined))
    },
  }
}

export const createUrlTransports = ({
  fetch,
  timeout,
}: Omit<TransportOptions, 'headers'>): UrlTransports => {
  const created = new Map<string, RpcTransport>()

  return (url) => {
    const transport =
      created.get(url) ?? createGrpcTransport(url, { fetch, timeout })

    created.set(url, transport)

    return transport
  }
}
