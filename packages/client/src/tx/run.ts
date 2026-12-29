import { fetchAccountInfo } from './gas.js'
import { invalid } from '../errors/index.js'
import { resolveAccount } from './signing.js'
import { getChainCache } from './chainCache.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { abortable, throwIfAborted } from './async.js'
import { assertEip712V1Support } from '../encoding/eip712.js'
import { notify, resolveTxOptions } from '../transport/index.js'
import { createSequenceStore, createSequenceManager } from './sequence.js'
import {
  assertAminoEncoding,
  assertProtoJsonEncoding,
} from '../encoding/assertEncodings.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { ChainCache } from './chainCache.js'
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
  readonly hasDefaultGateway?: boolean
}

export type TxContext = {
  readonly [CLIENT_INTERNAL]: TxInternals
}

export type TxRun = {
  readonly network: NetworkConfig
  readonly grpc: RpcTransport
  readonly gateway?: RpcTransport
  readonly broadcast?: RpcTransport
  readonly manager: SequenceManager
  readonly account: TxAccount
  readonly msgs: readonly EncodedMsg[]
  readonly options: ExecuteTxOptions
  readonly request: DeadlineRequestOptions
  readonly cache: ChainCache
  readonly hasDefaultGateway?: boolean
  readonly isSession?: boolean
  readonly takeResync: () => boolean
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

export const assertSignable = (
  { type, signMode }: Pick<TxAccount, 'type' | 'signMode'>,
  msgs: readonly EncodedMsg[],
): void => {
  if (signMode === 'eip712V2') {
    assertProtoJsonEncoding(msgs)
  }

  if (signMode === 'aminoJson') {
    if (type === 'eip712') {
      assertEip712V1Support(msgs)
    }

    assertAminoEncoding(msgs)
  }
}

export const createRun = async (
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options: ExecuteTxOptions,
): Promise<TxRun> => {
  const internals = context[CLIENT_INTERNAL]
  const { signal, headers, timeout } = options
  let hasResync = true

  if (msgs.length === 0) {
    throw invalid('msgs', 'A transaction needs at least one message')
  }

  throwIfAborted(signal)

  const account = await resolveAccount(
    internals.signer,
    internals.network,
    signal,
  )

  assertSignable(account, msgs)

  return {
    msgs,
    account,
    options,
    network: internals.network,
    hasDefaultGateway: internals.hasDefaultGateway,
    cache: getChainCache(internals.transports.grpc),
    grpc: internals.transports.grpc,
    gateway: internals.transports.web3Gateway,
    broadcast: internals.transports.broadcast,
    manager: getSequenceManager(internals),
    request: resolveTxOptions(internals, { signal, headers, timeout }),
    takeResync: () => {
      const canResync = hasResync

      hasResync = false

      return canResync
    },
  }
}

export const requireGateway = ({
  gateway,
  network,
}: Pick<TxRun, 'gateway' | 'network'>): RpcTransport => {
  if (!gateway) {
    throw invalid(
      'feeMode',
      `The network ${network.name} does not support fee delegation`,
    )
  }

  return gateway
}

export const emit = (
  { options: { onStatus } }: TxRun,
  event: TxStatusEvent,
): void => notify(onStatus, event)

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
