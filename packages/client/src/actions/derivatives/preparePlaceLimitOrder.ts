import * as v from 'valibot'
import { createAddressSchema } from '../schemas.js'
import { derivativeMarkets } from './marketCache.js'
import { resolveSender } from '../trading/parties.js'
import { parseUserInput } from '../../errors/index.js'
import { PrepareOrderError } from './prepareErrors.js'
import { needsLookup } from '../trading/orderTicks.js'
import { prepareOrderPlan } from '../trading/marketRefresh.js'
import { planOrder, createLimitOrderSchema } from './orderInput.js'
import { encodeCreateDerivativeLimitOrder } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { LimitOrderInput } from './orderInput.js'
import type { OrderPlan } from '../trading/marketRefresh.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'

export type PlaceDerivativeLimitOrderRequest = LimitOrderInput

export type PreparePlaceDerivativeLimitOrderRequest =
  PlaceDerivativeLimitOrderRequest & {
    /** An `inj1` or `0x` address. Defaults to the signer's. */
    readonly sender?: string
  }

const createRequestSchema = () =>
  v.intersect([
    createLimitOrderSchema(),
    v.object({ sender: v.optional(createAddressSchema()) }),
  ])

export type PreparePlaceDerivativeLimitOrderError = PrepareOrderError

export const PreparePlaceDerivativeLimitOrderError = PrepareOrderError

export const planLimitOrder = async (
  context: PrepareContext,
  request: PreparePlaceDerivativeLimitOrderRequest,
  options?: RequestOptions,
): Promise<OrderPlan> => {
  const { sender: from, ...order } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const sender = await resolveSender(context, from, options)
  const encode = planOrder({ order, sender })

  return {
    marketIds: needsLookup(order) ? [order.marketId] : [],
    build: (ticks) =>
      encodeCreateDerivativeLimitOrder({ sender, order: encode(ticks) }),
  }
}

/**
 * Builds the message of a limit order without sending it, to batch it with
 * others or to simulate it. Needs no signer when `sender` is given.
 *
 * The price and the quantity are rounded to the tick sizes of the market, unless
 * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
 * down and the one of a sell order up, so it is never worse than asked for. The
 * quantity is rounded down. Pass `expirationBlock` to sign with EIP-712 V1.
 *
 * @example
 * ```ts
 * const msg = await preparePlaceLimitOrder(client, {
 *   sender: 'inj1...',
 *   marketId: '0x...',
 *   orderType: 'buy',
 *   price: '25.5',
 *   quantity: '10',
 *   leverage: '5',
 * })
 * ```
 *
 * @throws {@link PreparePlaceDerivativeLimitOrderError}
 */
export const preparePlaceLimitOrder = async (
  context: PrepareContext,
  request: PreparePlaceDerivativeLimitOrderRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareOrderPlan(context, {
    options,
    markets: derivativeMarkets,
    plan: await planLimitOrder(context, request, options),
  })
