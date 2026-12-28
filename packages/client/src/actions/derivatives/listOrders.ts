import * as v from 'valibot'
import { OrdersRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { DerivativeOrderSide } from './types.js'
import { derivativeMarkets } from './marketCache.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { DERIVATIVE_LIMIT_ORDER_TYPES } from './orderInput.js'
import { toWireOrderType, toDerivativeOrder } from './normalize.js'
import { normalizeKnownMarketItems } from '../trading/marketCache.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  paginateByOffset,
  createOffsetPaginationEntries,
} from '../trading/offsetPagination.js'
import {
  toMarketIds,
  createCidSchema,
  createSubaccountIdSchema,
  createMarketFilterEntries,
} from '../trading/schemas.js'
import type { MarketFilter } from '../trading/schemas.js'
import type { DerivativeOrder, DerivativeLimitOrderType } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type ListDerivativeOrdersRequest = MarketFilter & {
  readonly subaccountId?: string
  readonly orderSide?: DerivativeOrderSide
  readonly orderType?: DerivativeLimitOrderType
  /** Only stop and take orders, or only the others. Both when omitted. */
  readonly isConditional?: boolean
  /** Also lists filled and canceled orders. Defaults to `false`. */
  readonly includeInactive?: boolean
  /** The client order id. */
  readonly cid?: string
  /** Items per page, at most `100`, which is the default. */
  readonly limit?: number
  /** A page's `nextCursor`, to resume from. */
  readonly cursor?: string
}

const MAX_LIMIT = 100

const createRequestSchema = () =>
  v.object({
    ...createMarketFilterEntries(),
    ...createOffsetPaginationEntries(MAX_LIMIT),
    cid: v.optional(createCidSchema()),
    isConditional: v.optional(v.boolean()),
    includeInactive: v.optional(v.boolean(), false),
    subaccountId: v.optional(createSubaccountIdSchema()),
    orderSide: v.optional(v.picklist(Object.values(DerivativeOrderSide))),
    orderType: v.optional(v.picklist(DERIVATIVE_LIMIT_ORDER_TYPES)),
  })

export type ListDerivativeOrdersError = DerivativesReadError

export const ListDerivativeOrdersError = DerivativesReadError

/**
 * Lists orders with human-readable prices, by default the open ones. The most
 * recently updated come first when filtered by market or subaccount, otherwise
 * they are in no particular order. Pages move along when orders are placed or
 * canceled in the meantime. Leaves out orders of unsupported market types, such
 * as binary options.
 *
 * @example
 * ```ts
 * const orders = listOrders(client, {
 *   marketId: '0x...',
 *   subaccountId: '0x...',
 * })
 *
 * for await (const { items } of orders) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListDerivativeOrdersError}
 */
export const listOrders = (
  context: TransportContext,
  request: ListDerivativeOrdersRequest = {},
  options?: RequestOptions,
): Paginated<DerivativeOrder> => {
  const { cursor, marketId, marketIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const query = { ...filters, marketIds: toMarketIds({ marketId, marketIds }) }
  const { orderType, isConditional } = query
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveDerivativeExchangeRPCClient(
    internals.transports.indexer,
  )

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'derivatives.listOrders',
    fetchItems: async (page) => {
      const message = OrdersRequest.create({
        ...query,
        ...page,
        isConditional: isConditional === undefined ? '' : `${isConditional}`,
        orderType: orderType ? toWireOrderType(orderType) : '',
      })
      const { orders } = await executeGrpcRead(
        (rpcOptions) => client.orders(message, rpcOptions).response,
        resolveReadOptions(internals, options),
      )

      return orders
    },
    normalize: (items) =>
      normalizeKnownMarketItems(
        context,
        { items, normalize: toDerivativeOrder, markets: derivativeMarkets },
        options,
      ),
  })
}
