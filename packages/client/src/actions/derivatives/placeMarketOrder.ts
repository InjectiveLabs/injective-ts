import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError } from '../../tx/index.js'
import { derivativeMarkets } from './marketCache.js'
import { executeOrderPlan } from '../trading/marketRefresh.js'
import { planMarketOrder } from './preparePlaceMarketOrder.js'
import type { TxContext } from '../../tx/index.js'
import type { PlaceDerivativeMarketOrderRequest } from './preparePlaceMarketOrder.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type PlaceDerivativeMarketOrderError = TxWriteError

export const PlaceDerivativeMarketOrderError = TxWriteError

/**
 * Places a market order for the signer. Resolves once the transaction is in a
 * block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * The `price` is the worst one to accept.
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
 *   orderType: 'sell',
 *   price: '24',
 *   quantity: '10',
 *   reduceOnly: true,
 * })
 * ```
 *
 * @throws {@link PlaceDerivativeMarketOrderError}
 */
export function placeMarketOrder(
  context: TxContext,
  request: PlaceDerivativeMarketOrderRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function placeMarketOrder(
  context: TxContext,
  request: PlaceDerivativeMarketOrderRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function placeMarketOrder(
  context: TxContext,
  request: PlaceDerivativeMarketOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function placeMarketOrder(
  context: TxContext,
  request: PlaceDerivativeMarketOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  return executeOrderPlan(context, {
    options,
    markets: derivativeMarkets,
    plan: await planMarketOrder(context, request, options),
  })
}
