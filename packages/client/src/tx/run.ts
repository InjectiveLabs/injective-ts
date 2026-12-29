import { fetchAccountInfo } from './gas.js'
import { invalid } from '../errors/index.js'
import { resolveAccount } from './signing.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { abortable, throwIfAborted } from './async.js'
import { notify, resolveTxOptions } from '../transport/index.js'
import { getChainCache, countInvalidation } from './chainCache.js'
import { createSequenceStore, createSequenceManager } from './sequence.js'
import {
  assertAminoEncoding,
  assertEip712V1Encoding,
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
  OnTxRecovery,
  NetworkConfig,
  TxStatusEvent,
  TxRecoveryEvent,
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
  readonly onTxRecovery?: OnTxRecovery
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
    const assertEncoding =
      type === 'eip712' ? assertEip712V1Encoding : assertAminoEncoding

    assertEncoding(msgs)
  }
}

export const startRun = (
  { [CLIENT_INTERNAL]: internals }: TxContext,
  content: Pick<TxRun, 'msgs' | 'account' | 'options'>,
): TxRun => {
  const { signal, headers, timeout } = content.options
  let hasResync = true

  return {
    ...content,
    network: internals.network,
    onTxRecovery: internals.onTxRecovery,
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

export const createRun = async (
  context: TxContext,
  msgs: readonly EncodedMsg[],
  options: ExecuteTxOptions,
): Promise<TxRun> => {
  const { signer, network } = context[CLIENT_INTERNAL]
  const { signal } = options

  if (msgs.length === 0) {
    throw invalid('msgs', 'A transaction needs at least one message')
  }

  throwIfAborted(signal)

  const account = await resolveAccount(signer, network, signal)

  assertSignable(account, msgs)

  return startRun(context, { msgs, account, options })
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

export const emitRecovery = (
  { onTxRecovery }: TxRun,
  event: TxRecoveryEvent,
): void => notify(onTxRecovery, event)

export const reserveSequence = (
  { manager, network, request: { signal, ...options } }: TxRun,
  address: string,
): Promise<SequenceReservation> =>
  abortable(manager.reserve(network.chainId, address, options), signal)

export const forgetSequence = (
  { manager, network }: Pick<TxRun, 'manager' | 'network'>,
  address: string,
): void => {
  countInvalidation(address)
  manager.invalidate(network.chainId, address)
}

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
