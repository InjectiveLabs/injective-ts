import * as v from 'valibot'
import { SpotSide } from './types.js'
import { toSpotOrder } from './normalize.js'
import { spotMarkets } from './marketCache.js'
import { STREAM_ORDERS } from './spot-service.js'
import { toMarketIdsInput } from './marketIds.js'
import { assertSubscribeOptions } from '../schemas.js'
import { isIncluded, subscribeItems } from '../trading/subscribeItems.js'
import {
  createIdListSchema,
  createMarketIdSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import {
  StreamError,
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotOrder } from './types.js'
import type {
  Subscription,
  TransportContext,
  SubscribeOptions,
} from '../../types/index.js'

export type SubscribeSpotOrdersRequest = {
  /** Of any of these markets. Of every market when omitted. */
  readonly marketIds?: readonly string[]
  readonly subaccountId?: string
  readonly orderSide?: SpotSide
}

const createRequestSchema = () =>
  v.object({
    subaccountId: v.optional(createSubaccountIdSchema()),
    orderSide: v.optional(v.picklist(Object.values(SpotSide))),
    marketIds: v.optional(createIdListSchema(createMarketIdSchema())),
  })

export type SubscribeSpotOrdersError =
  | StreamError
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const SubscribeSpotOrdersError = /* @__PURE__ */ makeErrorGuard(
  StreamError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Subscribes to spot orders. An order is an item each time it is placed,
 * filled or canceled: look at its `state`.
 *
 * @example
 * ```ts
 * const orders = subscribeOrders(client, { subaccountId: '0x...' })
 *
 * for await (const { orderHash, state } of orders) {
 *   console.log(orderHash, state)
 * }
 * ```
 *
 * @throws {@link SubscribeSpotOrdersError}
 */
export const subscribeOrders = (
  context: TransportContext,
  request: SubscribeSpotOrdersRequest = {},
  options?: SubscribeOptions,
): Subscription<SpotOrder> => {
  assertSubscribeOptions(options)

  const { marketIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const { subaccountId } = filters

  return subscribeItems(
    context,
    {
      markets: spotMarkets,
      method: STREAM_ORDERS,
      normalize: toSpotOrder,
      input: { ...filters, ...toMarketIdsInput({ marketIds }) },
      select: ({ order }) =>
        order &&
        isIncluded(marketIds, order.marketId) &&
        isIncluded(subaccountId && [subaccountId], order.subaccountId)
          ? order
          : undefined,
    },
    options,
  )
}
