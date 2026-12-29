import * as v from 'valibot'
import { assertTxOptions } from '../schemas.js'
import { broadcastRawTransaction } from '../../tx/index.js'
import {
  ChainError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  MempoolFullError,
  GrpcTransportError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
} from '../../errors/index.js'
import type { BroadcastRawOptions } from '../../tx/index.js'
import type {
  TxReceipt,
  BroadcastHandle,
  TransportContext,
} from '../../types/index.js'

export type BroadcastRawRequest = {
  /** An encoded and signed `TxRaw`. */
  readonly txBytes: Uint8Array
}

const createRequestSchema = () =>
  v.object({
    txBytes: v.pipe(
      v.instance(Uint8Array),
      v.check(({ length }) => length > 0, 'The transaction is empty'),
    ),
  })

export type BroadcastRawError =
  | ChainError
  | ValidationError
  | MempoolFullError
  | GrpcTransportError
  | SequenceMismatchError
  | AmbiguousBroadcastError

export const BroadcastRawError = /* @__PURE__ */ makeErrorGuard(
  ChainError,
  ValidationError,
  MempoolFullError,
  GrpcTransportError,
  SequenceMismatchError,
  AmbiguousBroadcastError,
)

/**
 * Sends a transaction that was signed elsewhere, exactly once. Resolves once it
 * is in a block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await broadcastRaw(client, { txBytes })
 * ```
 *
 * @throws {@link BroadcastRawError}
 */
export function broadcastRaw(
  context: TransportContext,
  request: BroadcastRawRequest,
  options?: BroadcastRawOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function broadcastRaw(
  context: TransportContext,
  request: BroadcastRawRequest,
  options: BroadcastRawOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function broadcastRaw(
  context: TransportContext,
  request: BroadcastRawRequest,
  options?: BroadcastRawOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function broadcastRaw(
  context: TransportContext,
  request: BroadcastRawRequest,
  options?: BroadcastRawOptions,
): Promise<TxReceipt | BroadcastHandle> {
  const { txBytes } = validateInput(createRequestSchema(), request)

  assertTxOptions(options)

  return broadcastRawTransaction(context, txBytes, options)
}
