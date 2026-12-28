import * as v from 'valibot'
import { DerivativeOrderSide } from './types.js'
import { toDerivativeOrder } from './normalize.js'
import { derivativeMarkets } from './marketCache.js'
import { assertSubscribeOptions } from '../schemas.js'
import { parseUserInput } from '../../errors/index.js'
import { ORDER_UPDATES } from './derivatives-service.js'
import { DerivativesStreamError } from './subscriptionErrors.js'
import { isIncluded, subscribeItems } from '../trading/subscribeItems.js'
import {
  toMarketIds,
  createIdListSchema,
  createMarketIdSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import type { DerivativeOrder } from './types.js'
import type {
  Subscription,
  TransportContext,
  SubscribeOptions,
} from '../../types/index.js'

export type SubscribeDerivativeOrdersRequest = {
  /** In any of these markets. In every market when omitted. */
  readonly marketIds?: readonly string[]
  readonly subaccountId?: string
  readonly orderSide?: DerivativeOrderSide
}

const createRequestSchema = () =>
  v.object({
    marketIds: v.optional(createIdListSchema(createMarketIdSchema())),
    subaccountId: v.optional(createSubaccountIdSchema()),
    orderSide: v.optional(v.picklist(Object.values(DerivativeOrderSide))),
  })

export type SubscribeDerivativeOrdersError = DerivativesStreamError

export const SubscribeDerivativeOrdersError = DerivativesStreamError

/**
 * Subscribes to orders. An order is an item each time it is placed, filled or
 * canceled: look at its `state`.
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
 * @throws {@link SubscribeDerivativeOrdersError}
 */
export const subscribeOrders = (
  context: TransportContext,
  request: SubscribeDerivativeOrdersRequest = {},
  options?: SubscribeOptions,
): Subscription<DerivativeOrder> => {
  assertSubscribeOptions(options)

  const { marketIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const { subaccountId } = filters
  const [marketId, ...otherMarketIds] = toMarketIds({ marketIds })

  return subscribeItems(
    context,
    {
      method: ORDER_UPDATES,
      markets: derivativeMarkets,
      normalize: toDerivativeOrder,
      input: {
        ...filters,
        ...(otherMarketIds.length === 0 && { marketId }),
      },
      // The server only takes one market.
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
