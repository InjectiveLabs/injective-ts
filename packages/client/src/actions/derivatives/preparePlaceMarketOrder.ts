import * as v from 'valibot'
import { createAddressSchema } from '../schemas.js'
import { derivativeMarkets } from './marketCache.js'
import { resolveSender } from '../trading/parties.js'
import { parseUserInput } from '../../errors/index.js'
import { PrepareOrderError } from './prepareErrors.js'
import { needsLookup } from '../trading/orderTicks.js'
import { prepareOrderPlan } from '../trading/marketRefresh.js'
import { planOrder, createMarketOrderSchema } from './orderInput.js'
import { encodeCreateDerivativeMarketOrder } from '../../encoding/exchange-messages.js'
import type { PrepareContext } from '../context.js'
import type { MarketOrderInput } from './orderInput.js'
import type { OrderPlan } from '../trading/marketRefresh.js'
import type { EncodedMsg, RequestOptions } from '../../types/index.js'

export type PlaceDerivativeMarketOrderRequest = MarketOrderInput

export type PreparePlaceDerivativeMarketOrderRequest =
  PlaceDerivativeMarketOrderRequest & {
    /** An `inj1` or `0x` address. Defaults to the signer's. */
    readonly sender?: string
  }

const createRequestSchema = () =>
  v.intersect([
    createMarketOrderSchema(),
    v.object({ sender: v.optional(createAddressSchema()) }),
  ])

export type PreparePlaceDerivativeMarketOrderError = PrepareOrderError

export const PreparePlaceDerivativeMarketOrderError = PrepareOrderError

export const planMarketOrder = async (
  context: PrepareContext,
  request: PreparePlaceDerivativeMarketOrderRequest,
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
      encodeCreateDerivativeMarketOrder({ sender, order: encode(ticks) }),
  }
}

/**
 * Builds the message of a market order without sending it, to batch it with
 * others or to simulate it. Needs no signer when `sender` is given.
 *
 * The `price` is the worst one to accept.
 *
 * The price and the quantity are rounded to the tick sizes of the market, unless
 * `strictTick` or `skipRounding` is set. The price of a buy order is rounded
 * down and the one of a sell order up, so it is never worse than asked for. The
 * quantity is rounded down.
 *
 * @example
 * ```ts
 * const msg = await preparePlaceMarketOrder(client, {
 *   sender: 'inj1...',
 *   marketId: '0x...',
 *   orderType: 'sell',
 *   price: '24',
 *   quantity: '10',
 *   reduceOnly: true,
 * })
 * ```
 *
 * @throws {@link PreparePlaceDerivativeMarketOrderError}
 */
export const preparePlaceMarketOrder = async (
  context: PrepareContext,
  request: PreparePlaceDerivativeMarketOrderRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareOrderPlan(context, {
    options,
    markets: derivativeMarkets,
    plan: await planMarketOrder(context, request, options),
  })
