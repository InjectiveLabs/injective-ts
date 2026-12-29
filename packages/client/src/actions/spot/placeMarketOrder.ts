import { rejectRole } from '../rejectRole.js'
import { spotMarkets } from './marketCache.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError } from '../../tx/index.js'
import { executeOrderPlan } from '../trading/marketRefresh.js'
import { planMarketOrder } from './preparePlaceMarketOrder.js'
import type { TxContext } from '../../tx/index.js'
import type { PlaceSpotMarketOrderRequest } from './preparePlaceMarketOrder.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type PlaceSpotMarketOrderError = TxWriteError

export const PlaceSpotMarketOrderError = TxWriteError

/**
 * Places a spot market order. `price` is the worst one to accept. Resolves once
 * the transaction is in a block or, with `confirm: 'broadcast'`, once the node
 * accepted it.
 *
 * The price and the quantity are rounded to the tick sizes of the market, unless
 * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
 * down and the one of a sell order up, so it is never worse than asked for. The
 * quantity is rounded down.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await placeMarketOrder(client, {
 *   marketId: '0x...',
 *   orderType: 'buy',
 *   price: '26',
 *   quantity: '10',
 * })
 * ```
 *
 * @throws {@link PlaceSpotMarketOrderError}
 */
export function placeMarketOrder(
  context: TxContext,
  request: PlaceSpotMarketOrderRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function placeMarketOrder(
  context: TxContext,
  request: PlaceSpotMarketOrderRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function placeMarketOrder(
  context: TxContext,
  request: PlaceSpotMarketOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function placeMarketOrder(
  context: TxContext,
  request: PlaceSpotMarketOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  return executeOrderPlan(context, {
    options,
    markets: spotMarkets,
    plan: await planMarketOrder(context, request, options),
  })
}
