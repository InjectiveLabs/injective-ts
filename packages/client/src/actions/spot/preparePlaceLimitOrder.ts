import * as v from 'valibot'
import { spotMarkets } from './marketCache.js'
import { resolveSender } from '../trading/parties.js'
import { needsLookup } from '../trading/orderTicks.js'
import { prepareOrderPlan } from '../trading/marketRefresh.js'
import { planSpotOrder, createLimitOrderSchema } from './orders.js'
import { createAddressSchema } from '../../encoding/addressSchema.js'
import { encodeCreateSpotLimitOrder } from '../../encoding/exchange-messages.js'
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
import type { SpotLimitOrderRequest } from './orders.js'
import type { OrderPlan } from '../trading/marketRefresh.js'
import type {
  EncodedMsg,
  RequestOptions,
  PrepareContext,
} from '../../types/index.js'

export type PlaceSpotLimitOrderRequest = SpotLimitOrderRequest

export type PreparePlaceSpotLimitOrderRequest = PlaceSpotLimitOrderRequest & {
  /** An `inj1` or `0x` address. Defaults to the signer's. */
  readonly sender?: string
}

const createRequestSchema = () =>
  v.intersect([
    createLimitOrderSchema(),
    v.object({ sender: v.optional(createAddressSchema()) }),
  ])

export type PreparePlaceSpotLimitOrderError =
  | SignerError
  | TimeoutError
  | ValidationError
  | UserRejectedError
  | GrpcTransportError
  | AccountMismatchError
  | UnexpectedResponseError

export const PreparePlaceSpotLimitOrderError = /* @__PURE__ */ makeErrorGuard(
  SignerError,
  TimeoutError,
  ValidationError,
  UserRejectedError,
  GrpcTransportError,
  AccountMismatchError,
  UnexpectedResponseError,
)

export const planLimitOrder = async (
  context: PrepareContext,
  request: PreparePlaceSpotLimitOrderRequest,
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
      encodeCreateSpotLimitOrder({ sender, order: encode(ticks) }),
  }
}

/**
 * Builds the message of a spot limit order without sending it, to batch it with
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
 * })
 * ```
 *
 * @throws {@link PreparePlaceSpotLimitOrderError}
 */
export const preparePlaceLimitOrder = async (
  context: PrepareContext,
  request: PreparePlaceSpotLimitOrderRequest,
  options?: RequestOptions,
): Promise<EncodedMsg> =>
  prepareOrderPlan(context, {
    options,
    markets: spotMarkets,
    plan: await planLimitOrder(context, request, options),
  })
