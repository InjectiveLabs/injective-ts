import { rejectRole } from '../rejectRole.js'
import { assertTxOptions } from '../schemas.js'
import { TxWriteError } from '../../tx/index.js'
import { derivativeMarkets } from './marketCache.js'
import { planLimitOrder } from './preparePlaceLimitOrder.js'
import { executeOrderPlan } from '../trading/marketRefresh.js'
import type { TxContext } from '../../tx/index.js'
import type { PlaceDerivativeLimitOrderRequest } from './preparePlaceLimitOrder.js'
import type {
  TxReceipt,
  BroadcastHandle,
  ExecuteTxOptions,
} from '../../types/index.js'

export type PlaceDerivativeLimitOrderError = TxWriteError

export const PlaceDerivativeLimitOrderError = TxWriteError

/**
 * Places a limit order for the signer. Resolves once the transaction is in a
 * block or, with `confirm: 'broadcast'`, once the node accepted it.
 *
 * The price and the quantity are rounded to the tick sizes of the market, unless
 * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
 * down and the one of a sell order up, so it is never worse than asked for. The
 * quantity is rounded down. Pass `expirationBlock` to sign with EIP-712 V1.
 *
 * A transaction that was sent but is not seen in a block in time is an
 * `AmbiguousBroadcastError`, never a `TimeoutError` or a `GrpcTransportError`.
 * It may still be included: look up its `txHash` before sending again.
 *
 * @example
 * ```ts
 * const { txHash } = await placeLimitOrder(client, {
 *   marketId: '0x...',
 *   orderType: 'buy',
 *   price: '25.5',
 *   quantity: '10',
 *   leverage: '5',
 * })
 * ```
 *
 * @throws {@link PlaceDerivativeLimitOrderError}
 */
export function placeLimitOrder(
  context: TxContext,
  request: PlaceDerivativeLimitOrderRequest,
  options?: ExecuteTxOptions & { readonly confirm?: 'included' },
): Promise<TxReceipt>
/** Resolves with a handle once the node accepted the transaction. */
export function placeLimitOrder(
  context: TxContext,
  request: PlaceDerivativeLimitOrderRequest,
  options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
): Promise<BroadcastHandle>
/** Resolves with what `options.confirm` asks for. */
export function placeLimitOrder(
  context: TxContext,
  request: PlaceDerivativeLimitOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle>
export async function placeLimitOrder(
  context: TxContext,
  request: PlaceDerivativeLimitOrderRequest,
  options?: ExecuteTxOptions,
): Promise<TxReceipt | BroadcastHandle> {
  assertTxOptions(options)
  rejectRole(request, 'sender', 'sender')

  return executeOrderPlan(context, {
    options,
    markets: derivativeMarkets,
    plan: await planLimitOrder(context, request, options),
  })
}
