import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError } from '../../tx/index.js'
import { derivativeMarkets } from './marketCache.js'
import { executeOrderPlan } from '../trading/marketRefresh.js'
import { planBatchUpdateOrders } from './prepareBatchUpdateOrders.js'
import type { TxContext } from '../../tx/index.js'
import type { BatchUpdateDerivativeOrdersRequest } from './prepareBatchUpdateOrders.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type BatchUpdateDerivativeOrdersError = TxWriteError

export const BatchUpdateDerivativeOrdersError = TxWriteError

/**
 * Cancels and creates several orders of the signer in one message. Resolves
 * once the transaction is in a block or, with `confirm: 'broadcast'`, once the
 * node accepted it.
 *
 * Prices and quantities are rounded to the tick sizes of their market, unless
 * `strictTick` or `skipRounding` is set on the order. The price of a buy order is
 * rounded down and the one of a sell order up, so it is never worse than asked
 * for. The quantity is rounded down.
 *
 * An order that can't be canceled or placed does not fail the transaction, nor
 * the other orders.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await batchUpdateOrders(client, {
 *   cancelAllMarketIds: ['0x...'],
 *   createLimitOrders: [
 *     {
 *       marketId: '0x...',
 *       orderType: 'buyPostOnly',
 *       price: '25.5',
 *       quantity: '10',
 *       leverage: '5',
 *     },
 *   ],
 * })
 * ```
 *
 * @throws {@link BatchUpdateDerivativeOrdersError}
 */
export function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateDerivativeOrdersRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateDerivativeOrdersRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateDerivativeOrdersRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateDerivativeOrdersRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  return executeOrderPlan(context, {
    options,
    markets: derivativeMarkets,
    plan: await planBatchUpdateOrders(context, request, options),
  })
}
