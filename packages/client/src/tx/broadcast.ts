import { BroadcastMode } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb'
import { ServiceClient as TxServiceClient } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/service_pb.client'
import { throwIfAborted } from './async.js'
import { assertWaitOptions } from './options.js'
import { computeTxHash } from '../encoding/tx.js'
import { ConfirmMode, CLIENT_INTERNAL } from '../types/index.js'
import {
  sleep,
  executeGrpcRead,
  withLenientText,
  executeGrpcWrite,
  resolveTxOptions,
  resolveReadOptions,
} from '../transport/index.js'
import {
  ChainError,
  TimeoutError,
  TransportError,
  MempoolFullError,
  toTransportError,
  MEMPOOL_FULL_CODE,
  GrpcTransportError,
  COSMOS_SDK_CODESPACE,
  parseSequenceMismatch,
  SequenceMismatchError,
  SEQUENCE_MISMATCH_CODE,
  AmbiguousBroadcastError,
} from '../errors/index.js'
import type { TxResponse } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/base/abci/v1beta1/abci_pb'
import type {
  TxReceipt,
  RequestOptions,
  BroadcastHandle,
  ClientTransports,
  TransportContext,
  WaitForTxOptions,
} from '../types/index.js'

export type BroadcastResult = {
  readonly txHash: string
  readonly code: number
  readonly codespace: string
  readonly rawLog: string
}

/** `timeout` applies to the broadcast, and to the wait for inclusion. */
export type BroadcastRawOptions = WaitForTxOptions & {
  /** Defaults to `included`. */
  readonly confirm?: ConfirmMode
}

export type SubmitOptions = {
  readonly signal?: AbortSignal
  readonly txHash?: string
}

const DEFAULT_WAIT_TIMEOUT_MS = 60_000
const DEFAULT_POLL_INTERVAL_MS = 500
const MIN_POLL_REQUEST_MS = 1_000
const MAX_POLL_REQUEST_MS = 10_000

const TX_IN_MEMPOOL_CACHE_CODE = 19

const normalizeTxHash = (txHash: string): string =>
  txHash.replace(/^0x/i, '').toUpperCase()

const isDenied = ({ code }: TransportError): boolean =>
  code === 'UNAUTHENTICATED' ||
  code === 'INVALID_ARGUMENT' ||
  code === 'PERMISSION_DENIED'

const isRefused = (error: TransportError): boolean =>
  error.code === 'UNIMPLEMENTED' || isDenied(error)

const isInMempool = ({ code, codespace }: BroadcastResult): boolean =>
  codespace === COSMOS_SDK_CODESPACE && code === TX_IN_MEMPOOL_CACHE_CODE

const toChainError = ({
  code,
  rawLog,
  txHash,
  codespace,
}: Omit<BroadcastResult, 'txHash'> & {
  readonly txHash?: string
}): ChainError => {
  const options = { code, codespace, rawLog, txHash }

  if (codespace === COSMOS_SDK_CODESPACE && code === SEQUENCE_MISMATCH_CODE) {
    return (
      parseSequenceMismatch(rawLog, { txHash }) ??
      new SequenceMismatchError(rawLog, options)
    )
  }

  if (codespace === COSMOS_SDK_CODESPACE && code === MEMPOOL_FULL_CODE) {
    return new MempoolFullError(rawLog || 'The mempool is full', options)
  }

  return new ChainError(
    rawLog || `The transaction failed with code ${code} (${codespace})`,
    options,
  )
}

export const submitOnce = async (
  submit: () => Promise<BroadcastResult>,
  { signal, txHash }: SubmitOptions = {},
): Promise<string> => {
  throwIfAborted(signal)

  let result: BroadcastResult

  try {
    result = await submit()
  } catch (error) {
    if (!(error instanceof TransportError) || isRefused(error)) {
      throw error
    }

    throw new AmbiguousBroadcastError(
      `The transaction may have been sent: ${error.message}`,
      { txHash, cause: error, code: error.code, status: error.status },
    )
  }

  const hash = normalizeTxHash(result.txHash || txHash || '')

  if (result.code !== 0 && !isInMempool(result)) {
    throw toChainError({ ...result, txHash: hash || undefined })
  }

  if (!hash) {
    throw new AmbiguousBroadcastError(
      'The transaction was accepted, but the server did not return its hash',
    )
  }

  return hash
}

export const submitTxBytes = (
  { grpc, broadcast = grpc }: Pick<ClientTransports, 'grpc' | 'broadcast'>,
  txBytes: Uint8Array,
  options: RequestOptions = {},
): Promise<string> => {
  const client = new TxServiceClient(broadcast)
  const txHash = computeTxHash(txBytes)

  return submitOnce(
    async () => {
      const { txResponse } = await executeGrpcWrite(
        (rpcOptions) =>
          client.broadcastTx(
            { txBytes, mode: BroadcastMode.SYNC },
            withLenientText(rpcOptions),
          ).response,
        options,
      )

      if (!txResponse) {
        throw new GrpcTransportError('The node returned no result')
      }

      const { code, codespace, rawLog } = txResponse

      return { code, codespace, rawLog, txHash }
    },
    { txHash, signal: options.signal },
  )
}

const toReceipt = ({
  code,
  events,
  height,
  rawLog,
  txhash,
  gasUsed,
  codespace,
  gasWanted,
  timestamp,
}: TxResponse): TxReceipt => ({
  code,
  height,
  rawLog,
  gasUsed,
  codespace,
  gasWanted,
  txHash: normalizeTxHash(txhash),
  ...(timestamp && { timestamp }),
  events: events.map(({ type, attributes }) => ({
    type,
    attributes: attributes.map(({ key, value }) => ({ key, value })),
  })),
})

export const fetchTxReceipt = async (
  { [CLIENT_INTERNAL]: internals }: TransportContext,
  txHash: string,
  options?: RequestOptions,
): Promise<TxReceipt> => {
  const client = new TxServiceClient(internals.transports.grpc)
  const hash = normalizeTxHash(txHash)

  const { txResponse } = await executeGrpcRead(
    (rpcOptions) =>
      client.getTx({ hash }, withLenientText(rpcOptions)).response,
    { ...resolveReadOptions(internals, options), txHash: hash },
  ).catch((error: unknown) => {
    throw toTransportError(error)
  })

  if (!txResponse) {
    throw new GrpcTransportError(`tx not found: ${hash}`, {
      txHash: hash,
      code: 'NOT_FOUND',
    })
  }

  return toReceipt(txResponse)
}

export const waitForTransaction = async (
  context: TransportContext,
  txHash: string,
  {
    signal,
    headers,
    timeout = DEFAULT_WAIT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  }: WaitForTxOptions = {},
): Promise<TxReceipt> => {
  const deadline = Date.now() + timeout

  for (;;) {
    try {
      const receipt = await fetchTxReceipt(context, txHash, {
        signal,
        headers,
        retries: 0,
        timeout: Math.min(
          Math.max(deadline - Date.now(), MIN_POLL_REQUEST_MS),
          MAX_POLL_REQUEST_MS,
        ),
      })

      if (receipt.code !== 0) {
        throw toChainError(receipt)
      }

      return receipt
    } catch (error) {
      if (
        !(error instanceof TransportError) ||
        isDenied(error) ||
        (signal?.aborted && error.code === 'CANCELLED')
      ) {
        throw error
      }

      if (Date.now() >= deadline) {
        throw new TimeoutError(
          `The transaction was not included within ${timeout}ms`,
          {
            cause: error,
            code: 'DEADLINE_EXCEEDED',
            txHash: normalizeTxHash(txHash),
          },
        )
      }
    }

    await sleep(Math.min(pollIntervalMs, deadline - Date.now()), signal)
  }
}

export const createBroadcastHandle = (
  context: TransportContext,
  txHash: string,
  defaults: Pick<WaitForTxOptions, 'headers' | 'pollIntervalMs'>,
): BroadcastHandle => ({
  txHash,
  waitForInclusion: async (options) => {
    assertWaitOptions(options)

    return waitForTransaction(context, txHash, { ...defaults, ...options })
  },
})

export const confirmInclusion = async (
  { txHash, waitForInclusion }: BroadcastHandle,
  options: WaitForTxOptions,
): Promise<TxReceipt> => {
  try {
    return await waitForInclusion(options)
  } catch (error) {
    if (!(error instanceof TransportError)) {
      throw error
    }

    const { code, status, message } = error

    throw new AmbiguousBroadcastError(
      `The transaction was sent, but may not be included: ${message}`,
      { code, status, txHash, cause: error },
    )
  }
}

export function broadcastRawTransaction(
  context: TransportContext,
  txBytes: Uint8Array,
  options: BroadcastRawOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
export function broadcastRawTransaction(
  context: TransportContext,
  txBytes: Uint8Array,
  options?: BroadcastRawOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
export function broadcastRawTransaction(
  context: TransportContext,
  txBytes: Uint8Array,
  options?: BroadcastRawOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function broadcastRawTransaction(
  context: TransportContext,
  txBytes: Uint8Array,
  {
    signal,
    confirm,
    headers,
    timeout,
    pollIntervalMs,
  }: BroadcastRawOptions = {},
): Promise<TxReceipt | BroadcastHandle> {
  const internals = context[CLIENT_INTERNAL]
  const txHash = await submitTxBytes(
    internals.transports,
    txBytes,
    resolveTxOptions(internals, { signal, headers, timeout }),
  )
  const handle = createBroadcastHandle(context, txHash, {
    headers,
    pollIntervalMs,
  })

  return confirm === ConfirmMode.broadcast
    ? handle
    : confirmInclusion(handle, { signal, timeout })
}
