import * as v from 'valibot'
import { spotMarkets } from './marketCache.js'
import { resolveSender } from '../trading/parties.js'
import { needsLookup } from '../trading/orderTicks.js'
import { prepareOrderPlan } from '../trading/marketRefresh.js'
import { planSpotOrder, createMarketOrderSchema } from './orders.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { encodeCreateSpotMarketOrder } from '../../encoding/exchange-messages.js'
import {
  SignerError,
  TimeoutError,
  validateInput,
  makeErrorGuard,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotMarketOrderRequest } from './orders.js'
import type { OrderPlan } from '../trading/marketRefresh.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

/** `price` is the worst one to accept. */
export type PlaceSpotMarketOrderRequest = SpotMarketOrderRequest

export type PreparePlaceSpotMarketOrderRequest = PlaceSpotMarketOrderRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.intersect([
    createMarketOrderSchema(),
    v.object({ sender: v.optional(createAddressSchema()) }),
  ])

export type PreparePlaceSpotMarketOrderError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError
  | UnexpectedResponseError

export const PreparePlaceSpotMarketOrderError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
)

export const planMarketOrder = async (
  context: PrepareContext,
  request: PreparePlaceSpotMarketOrderRequest,
  options?: RequestOptions,
): Promise<OrderPlan> => {
  const { sender: from, ...order } = validateInput(
    createRequestSchema(),
    request,
  )
  const sender = await resolveSender(context, from, options)

  const encode = planSpotOrder({ order, sender })

  return {
    marketIds: needsLookup(order) ? [order.marketId] : [],
    build: (ticks) =>
      encodeCreateSpotMarketOrder({ sender, order: encode(ticks) }),
  }
}

/**
 * Builds the message of a spot market order without sending it, to batch it
 * with others or to simulate it. `price` is the worst one to accept. Needs no
 * signer when `sender` is given.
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
 *   orderType: 'buy',
 *   price: '26',
 *   quantity: '10',
 * })
 * ```
 *
 * @throws {@link PreparePlaceSpotMarketOrderError}
 */
export const preparePlaceMarketOrder = async (
  context: PrepareContext,
  request: PreparePlaceSpotMarketOrderRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareOrderPlan(context, {
    options,
    markets: spotMarkets,
    plan: await planMarketOrder(context, request, options),
  })
