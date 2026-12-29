import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { NetworkConfig } from './network.js'
import type { EncodedMsg, RequestOptions } from './common.js'
import type { FeeMode, OnTxRecovery, ExecuteTxOptions } from './tx.js'
import type { Signer, Eip712Signer, CosmosDirectSigner } from './signer.js'

export const CLIENT_INTERNAL: unique symbol = /* @__PURE__ */ Symbol(
  'injective.client.internal',
)

export type ClientTransports = {
  readonly grpc: RpcTransport
  readonly indexer: RpcTransport
  readonly web3Gateway?: RpcTransport
  /** Only sends transactions. Defaults to `grpc`. */
  readonly broadcast?: RpcTransport
}

export type TransportInternals = {
  readonly network: NetworkConfig
  readonly transports: ClientTransports
  readonly retries?: number
  readonly timeout?: number
  readonly connectTo?: (url: string) => RpcTransport
}

export type ClientInternals = TransportInternals & {
  readonly signer?: Signer
  readonly feeMode: FeeMode
  readonly onTxRecovery?: OnTxRecovery
} & Partial<SessionRouting>

export type SigningClientInternals = ClientInternals & {
  readonly signer: Signer
}

/** All a read action needs. */
export type TransportContext = {
  readonly [CLIENT_INTERNAL]: TransportInternals
}

/** All a `prepare*` action needs. The signer is only asked for its address. */
export type PrepareContext = {
  readonly [CLIENT_INTERNAL]: TransportInternals &
    Pick<ClientInternals, 'signer'>
}

/** What every client is, with or without a signer. */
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
  readonly isSimulation?: boolean
}

export type TxOutcome = 'accepted' | 'failed'

export type RoutedTx = TxRoute & {
  readonly isSession?: boolean
  readonly onBroadcast?: () => void
  readonly onSettled?: () => void
  readonly onOutcome?: (outcome: TxOutcome, error?: unknown) => void
}

export type TxRouter = (route: TxRoute) => Promise<RoutedTx>

export type GetSessionSigner = (
  options?: Pick<RequestOptions, 'signal'>,
) => Promise<Eip712Signer>

/** Signs transactions as the session. Never hand it to the app. */
export type GetSessionDirectSigner = (
  options?: Pick<RequestOptions, 'signal'>,
) => Promise<CosmosDirectSigner>

export type SessionRouting = {
  readonly txRouter: TxRouter
  readonly canFallBackToWallet: boolean
  readonly getSessionSigner: GetSessionSigner
  readonly getSessionDirectSigner: GetSessionDirectSigner
}
