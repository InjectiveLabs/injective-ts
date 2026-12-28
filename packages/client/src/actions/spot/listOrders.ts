import * as v from 'valibot'
import { SpotSide } from './types.js'
import { ORDERS } from './spot-service.js'
import { toSpotOrder } from './normalize.js'
import { spotMarkets } from './marketCache.js'
import { toMarketIdsInput } from './marketIds.js'
import { callIndexer } from '../trading/callIndexer.js'
import { normalizeKnownMarketItems } from '../trading/marketCache.js'
import {
  paginateByOffset,
  createOffsetPaginationEntries,
} from '../trading/offsetPagination.js'
import {
  createCidSchema,
  createSubaccountIdSchema,
  createMarketFilterEntries,
} from '../trading/schemas.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotOrder } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

export type ListSpotOrdersRequest = Omit<
  PaginationRequest,
  'limit' | 'reverse'
> & {
  /** Items per page, at most and by default `100`. */
  readonly limit?: number
  readonly marketId?: string
  /** Of any of these markets. */
  readonly marketIds?: readonly string[]
  readonly subaccountId?: string
  readonly orderSide?: SpotSide
  /** Also lists filled and canceled orders. Defaults to `false`. */
  readonly includeInactive?: boolean
  /** The id that the client gave the order. */
  readonly cid?: string
}

const MAX_LIMIT = 100

const createRequestSchema = () =>
  v.object({
    ...createMarketFilterEntries(),
    ...createOffsetPaginationEntries(MAX_LIMIT),
    cid: v.optional(createCidSchema()),
    includeInactive: v.optional(v.boolean(), false),
    subaccountId: v.optional(createSubaccountIdSchema()),
    orderSide: v.optional(v.picklist(Object.values(SpotSide))),
  })

export type ListSpotOrdersError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListSpotOrdersError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists spot orders, the newest first. Only open ones by default. An order can
 * show up on two pages when others are placed in between.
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
 * @throws {@link ListSpotOrdersError}
 */
export const listOrders = (
  context: TransportContext,
  request: ListSpotOrdersRequest = {},
  options?: RequestOptions,
): Paginated<SpotOrder> => {
  const { cursor, marketId, marketIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const query = { ...filters, ...toMarketIdsInput({ marketId, marketIds }) }

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'spot.listOrders',
    fetchItems: async (page) => {
      const { orders } = await callIndexer(
        context,
        ORDERS,
        { ...query, ...page },
        options,
      )

      return orders
    },
    normalize: (items) =>
      normalizeKnownMarketItems(
        context,
        { items, markets: spotMarkets, normalize: toSpotOrder },
        options,
      ),
  })
}
