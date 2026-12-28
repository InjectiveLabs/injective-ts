import { fetchAccountInfo } from './gas.js'
import { invalid } from '../errors/index.js'
import { resolveAccount } from './signing.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { abortable, throwIfAborted } from './async.js'
import { resolveTxOptions } from '../transport/index.js'
import { assertEip712V1Support } from '../encoding/eip712.js'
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

  const account = await resolveAccount(
    internals.signer,
    internals.network,
    signal,
  )

  if (account.type === 'eip712' && account.signMode === 'aminoJson') {
    assertEip712V1Support(msgs)
  }

  return {
    msgs,
    account,
    options,
    network: internals.network,
    grpc: internals.transports.grpc,
    gateway: internals.transports.web3Gateway,
    manager: getSequenceManager(internals),
    request: resolveTxOptions(internals, { signal, headers, timeout }),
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

const callListener = async <Args extends unknown[]>(
  listener: ((...args: Args) => void) | undefined,
  ...args: Args
): Promise<void> => listener?.(...args)

export const notify = <Args extends unknown[]>(
  listener: ((...args: Args) => void) | undefined,
  ...args: Args
): void => {
  callListener(listener, ...args).catch(ignoreListenerError)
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
