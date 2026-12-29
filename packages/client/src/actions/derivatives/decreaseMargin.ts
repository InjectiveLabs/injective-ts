import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareDecreaseMargin } from './prepareDecreaseMargin.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { DecreaseMarginRequest } from './prepareDecreaseMargin.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type DecreaseMarginError = TxWriteError

export const DecreaseMarginError = TxWriteError

/**
 * Takes margin out of a position of the signer. Resolves once the transaction
 * is in a block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await decreaseMargin(client, {
 *   marketId: '0x...',
 *   amount: '50',
 * })
 * ```
 *
 * @throws {@link DecreaseMarginError}
 */
export function decreaseMargin(
  context: TxContext,
  request: DecreaseMarginRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function decreaseMargin(
  context: TxContext,
  request: DecreaseMarginRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function decreaseMargin(
  context: TxContext,
  request: DecreaseMarginRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function decreaseMargin(
  context: TxContext,
  request: DecreaseMarginRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareDecreaseMargin(context, request, options)

  return executeTransaction(context, [msg], options)
}
