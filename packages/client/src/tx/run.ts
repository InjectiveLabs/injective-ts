import { fetchAccountInfo } from './gas.js'
import { resolveAccount } from './signing.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { abortable, throwIfAborted } from './async.js'
import { resolveTxOptions } from '../transport/index.js'
import { invalid, TransportError } from '../errors/index.js'
import { createSequenceStore, createSequenceManager } from './sequence.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { TxAccount, TxContent } from './signing.js'
import type { DeadlineRequestOptions } from '../transport/index.js'
import type {
  SequenceStore,
  SequenceManager,
  SequenceReservation,
} from './sequence.js'
import type {
  TxFee,
  EncodedMsg,
  NetworkConfig,
  TxStatusEvent,
  ExecuteTxOptions,
  SigningClientInternals,
} from '../types/index.js'

export type TxInternals = SigningClientInternals & {
  readonly sequenceManager?: SequenceManager
  readonly hasDefaultGrpc?: boolean
}

export type TxContext = {
  readonly [CLIENT_INTERNAL]: TxInternals
}

export type TxRun = {
  readonly network: NetworkConfig
  readonly grpc: RpcTransport
  readonly gateway?: RpcTransport
  readonly manager: SequenceManager
  readonly account: TxAccount
  readonly msgs: readonly EncodedMsg[]
  readonly options: ExecuteTxOptions
  readonly request: DeadlineRequestOptions
}

const sequenceManagers = /* @__PURE__ */ new WeakMap<
  RpcTransport,
  SequenceManager
>()

const sequenceStores = /* @__PURE__ */ new Map<string, SequenceStore>()

const getSequenceStore = ({
  chainId,
  endpoints,
}: NetworkConfig): SequenceStore => {
  const key = `${chainId} ${endpoints.grpc}`
  const store = sequenceStores.get(key) ?? createSequenceStore()

  sequenceStores.set(key, store)

  return store
}

const getSequenceManager = ({
  network,
  hasDefaultGrpc,
  sequenceManager,
  transports: { grpc },
}: TxInternals): SequenceManager => {
  const existing = sequenceManager ?? sequenceManagers.get(grpc)

  if (existing) {
    return existing
  }

  const manager = createSequenceManager(
    (_chainId, address, options) => fetchAccountInfo(grpc, address, options),
    { store: hasDefaultGrpc ? getSequenceStore(network) : undefined },
  )

  sequenceManagers.set(grpc, manager)

  return manager
}

export const createRun = async (
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options: ExecuteTxOptions,
): Promise<TxRun> => {
  const internals = context[CLIENT_INTERNAL]
  const { signal, headers, timeout } = options

  if (msgs.length === 0) {
    throw invalid('msgs', 'A transaction needs at least one message')
  }

  throwIfAborted(signal)

  return {
    msgs,
    options,
    network: internals.network,
    grpc: internals.transports.grpc,
    gateway: internals.transports.web3Gateway,
    manager: getSequenceManager(internals),
    request: resolveTxOptions(internals, { signal, headers, timeout }),
    account: await resolveAccount(internals.signer, internals.network, signal),
  }
}

export const requireGateway = ({ gateway, network }: TxRun): RpcTransport => {
  if (!gateway) {
    throw invalid(
      'feeMode',
      `The network ${network.name} does not support fee delegation`,
    )
  }

  return gateway
}

const ignoreListenerError = (): void => undefined

const notifyStatusListener = async (
  { options: { onStatus } }: TxRun,
  event: TxStatusEvent,
): Promise<void> => onStatus?.(event)

export const emit = (run: TxRun, event: TxStatusEvent): void => {
  notifyStatusListener(run, event).catch(ignoreListenerError)
}

export const isNotFound = (error: unknown): boolean =>
  error instanceof TransportError && error.code === 'NOT_FOUND'

export const reserveSequence = (
  { manager, network, request: { signal, ...options } }: TxRun,
  address: string,
): Promise<SequenceReservation> =>
  abortable(manager.reserve(network.chainId, address, options), signal)

export const createContent = (
  { msgs, network, options: { memo = '' } }: TxRun,
  fee: TxFee,
  timeoutHeight = 0n,
): TxContent => ({
  fee,
  msgs,
  memo,
  timeoutHeight,
  chainId: network.chainId,
})
