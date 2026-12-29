import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareIncreaseMargin } from './prepareIncreaseMargin.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { IncreaseMarginRequest } from './prepareIncreaseMargin.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type IncreaseMarginError = TxWriteError

export const IncreaseMarginError = TxWriteError

/**
 * Adds margin to a position of the signer. Resolves once the transaction is in
 * a block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await increaseMargin(client, {
 *   marketId: '0x...',
 *   amount: '50',
 * })
 * ```
 *
 * @throws {@link IncreaseMarginError}
 */
export function increaseMargin(
  context: TxContext,
  request: IncreaseMarginRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function increaseMargin(
  context: TxContext,
  request: IncreaseMarginRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function increaseMargin(
  context: TxContext,
  request: IncreaseMarginRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function increaseMargin(
  context: TxContext,
  request: IncreaseMarginRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareIncreaseMargin(context, request, options)

  return executeTransaction(context, [msg], options)
}
