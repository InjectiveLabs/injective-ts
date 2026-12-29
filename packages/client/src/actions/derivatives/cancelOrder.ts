import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { prepareCancelOrder } from './prepareCancelOrder.js'
import { TxWriteError, executeTransaction } from '../../tx/index.js'
import type { TxContext } from '../../tx/index.js'
import type { CancelDerivativeOrderRequest } from './prepareCancelOrder.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type CancelDerivativeOrderError = TxWriteError

export const CancelDerivativeOrderError = TxWriteError

/**
 * Cancels an order of the signer, of any type. Resolves once the transaction is
 * in a block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await cancelOrder(client, {
 *   marketId: '0x...',
 *   orderHash: '0x...',
 * })
 * ```
 *
 * @throws {@link CancelDerivativeOrderError}
 */
export function cancelOrder(
  context: TxContext,
  request: CancelDerivativeOrderRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function cancelOrder(
  context: TxContext,
  request: CancelDerivativeOrderRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function cancelOrder(
  context: TxContext,
  request: CancelDerivativeOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function cancelOrder(
  context: TxContext,
  request: CancelDerivativeOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  const msg = await prepareCancelOrder(context, request, options)

  return executeTransaction(context, [msg], options)
}
