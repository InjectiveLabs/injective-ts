import { CLIENT_INTERNAL } from '../types/index.js'
import { resolveSignerAddress } from '../tx/signerAddress.js'
import { executeGrpcRead, resolveReadOptions } from '../transport/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { UrlTransports } from './transports.js'
import type {
  Signer,
  QueryEndpoint,
  ClientInternals,
  ExtensionContext,
  SigningClientContext,
  SigningExtensionContext,
} from '../types/index.js'

export type ExtensionInternals = ClientInternals & {
  readonly connectTo: UrlTransports
}

const resolveTransport = (
  { transports, connectTo }: ExtensionInternals,
  endpoint: QueryEndpoint = 'chain',
): RpcTransport => {
  if (typeof endpoint === 'object') {
    return connectTo(endpoint.url)
  }

  return endpoint === 'indexer' ? transports.indexer : transports.grpc
}

export const createExtensionContext = (
  internals: ExtensionInternals,
  state: unknown,
): ExtensionContext<unknown> => ({
  state,
  network: internals.network,
  [CLIENT_INTERNAL]: internals,
  query: async (Service, call, { endpoint, ...options } = {}) => {
    const service = new Service(resolveTransport(internals, endpoint))

    return executeGrpcRead(
      (rpcOptions) => call(service, rpcOptions).response,
      resolveReadOptions(internals, options),
    )
  },
})

export const createSigningExtensionContext = (
  internals: ExtensionInternals & { readonly signer: Signer },
  state: unknown,
): SigningExtensionContext<unknown> => {
  const client: SigningClientContext = { [CLIENT_INTERNAL]: internals }

  return {
    ...createExtensionContext(internals, state),
    ...client,
    signer: internals.signer,
    getAddress: ({ signal } = {}) =>
      resolveSignerAddress(client, 'signer', signal),
  }
}
