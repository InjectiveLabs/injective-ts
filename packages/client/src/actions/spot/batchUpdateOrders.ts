import { rejectRole } from '../rejectRole.js'
import { spotMarkets } from './marketCache.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError } from '../../tx/index.js'
import { executeOrderPlan } from '../trading/marketRefresh.js'
import { planBatchUpdateOrders } from './prepareBatchUpdateOrders.js'
import type { TxContext } from '../../tx/index.js'
import type { BatchUpdateSpotOrdersRequest } from './prepareBatchUpdateOrders.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type BatchUpdateSpotOrdersError = TxWriteError

export const BatchUpdateSpotOrdersError = TxWriteError

/**
 * Cancels and places several spot orders in one message. Orders are canceled
 * before new ones are placed. Resolves once the transaction is in a block or,
 * with `confirm: 'broadcast'`, once the node accepted it.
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
 *     { marketId: '0x...', orderType: 'buy', price: '25', quantity: '1' },
 *     { marketId: '0x...', orderType: 'sell', price: '26', quantity: '1' },
 *   ],
 * })
 * ```
 *
 * @throws {@link BatchUpdateSpotOrdersError}
 */
export function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateSpotOrdersRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateSpotOrdersRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateSpotOrdersRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function batchUpdateOrders(
  context: TxContext,
  request: BatchUpdateSpotOrdersRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  return executeOrderPlan(context, {
    options,
    markets: spotMarkets,
    plan: await planBatchUpdateOrders(context, request, options),
  })
}
