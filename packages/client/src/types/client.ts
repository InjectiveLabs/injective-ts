import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { FeeMode } from './tx.js'
import type { Signer } from './signer.js'
import type { NetworkConfig } from './network.js'

export const CLIENT_INTERNAL: unique symbol = /* @__PURE__ */ Symbol(
  'injective.client.internal',
)

export type ClientTransports = {
  readonly grpc: RpcTransport
  readonly indexer: RpcTransport
  readonly web3Gateway?: RpcTransport
}

export type TransportInternals = {
  readonly network: NetworkConfig
  readonly transports: ClientTransports
  readonly retries?: number
  readonly timeout?: number
}

export type ClientInternals = TransportInternals & {
  readonly signer?: Signer
  readonly feeMode: FeeMode
  readonly decorators: readonly ClientDecorator[]
}

export type SigningClientInternals = ClientInternals & {
  readonly signer: Signer
}

/** All a read action needs. */
export type TransportContext = {
  readonly [CLIENT_INTERNAL]: TransportInternals
}

/** What decorators receive, with or without a signer. */
export type ClientContext = {
  readonly [CLIENT_INTERNAL]: ClientInternals
}

/** All a write action needs. */
export type SigningClientContext = {
  readonly [CLIENT_INTERNAL]: SigningClientInternals
}

/**
 * Attaches scopes to a client. `Read` is what a client without a signer gets,
 * `Write` what one with a signer gets.
 */
export type ClientDecorator<
  Read extends object = object,
  Write extends Read = Read,
> = {
  (context: SigningClientContext): Write
  (context: ClientContext): Read
}

type NoScopes = Record<never, never>

export type BaseClient<
  Read extends object = NoScopes,
  Write extends Read = Read,
> = ClientContext &
  Read & {
    /**
     * Returns a new client with the decorator's scopes attached.
     *
     * @throws `ValidationError` when the client already has a property with the
     * name of a scope
     */
    extend<NewRead extends object, NewWrite extends NewRead>(
      decorator: ClientDecorator<NewRead, NewWrite>,
    ): BaseClient<Read & NewRead, Write & NewWrite>
    /**
     * Returns a new client that can sign, with the same scopes attached.
     *
     * @throws `ValidationError` without a signer, or when scopes collide once
     * there is one
     */
    withSigner(signer: Signer): SigningBaseClient<Read, Write>
  }

export type SigningBaseClient<
  Read extends object = NoScopes,
  Write extends Read = Read,
> = SigningClientContext &
  Write & {
    /**
     * Returns a new client with the decorator's scopes attached.
     *
     * @throws `ValidationError` when the client already has a property with the
     * name of a scope
     */
    extend<NewRead extends object, NewWrite extends NewRead>(
      decorator: ClientDecorator<NewRead, NewWrite>,
    ): SigningBaseClient<Read & NewRead, Write & NewWrite>
    /**
     * Returns a new client that signs with another signer.
     *
     * @throws `ValidationError` without a signer, or when scopes collide with it
     */
    withSigner(signer: Signer): SigningBaseClient<Read, Write>
  }
