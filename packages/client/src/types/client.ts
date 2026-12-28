import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { Signer } from './signer.js'
import type { EncodedMsg } from './common.js'
import type { NetworkConfig } from './network.js'
import type { FeeMode, ExecuteTxOptions } from './tx.js'

export const CLIENT_INTERNAL: unique symbol = /* @__PURE__ */ Symbol(
  'injective.client.internal',
)

export const CLIENT_PATCH: unique symbol = /* @__PURE__ */ Symbol(
  'injective.client.patch',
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
  readonly txRouter?: TxRouter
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

export type UnroutedContext = {
  readonly [CLIENT_INTERNAL]: SigningClientInternals & {
    readonly txRouter?: never
  }
}

export type TxRoute = {
  readonly context: UnroutedContext
  readonly msgs: readonly EncodedMsg[]
  readonly options: ExecuteTxOptions
}

export type TxOutcome = 'accepted' | 'failed'

export type RoutedTx = TxRoute & {
  readonly onOutcome?: (outcome: TxOutcome, error?: unknown) => void
}

export type TxRouter = (route: TxRoute) => Promise<RoutedTx>

export type ClientPatch = {
  readonly [CLIENT_PATCH]?: Partial<Pick<ClientInternals, 'txRouter'>>
}

/**
 * Attaches scopes to a client. `Read` is what a client without a signer gets,
 * `Write` what one with a signer gets.
 */
export type ClientDecorator<
  Read extends object = object,
  Write extends Read = Read,
> = {
  (context: SigningClientContext): Write & ClientPatch
  (context: ClientContext): Read & ClientPatch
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
