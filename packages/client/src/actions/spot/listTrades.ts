import * as v from 'valibot'
import { TradesRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import { toSpotTrade } from './normalize.js'
import { spotMarkets } from './marketCache.js'
import { toMarketIdsInput } from './marketIds.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { SpotSide, SpotExecutionSide } from './types.js'
import { normalizeKnownMarketItems } from '../trading/marketCache.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  paginateByOffset,
  createOffsetPaginationEntries,
} from '../trading/offsetPagination.js'
import {
  hasTradeFilter,
  MISSING_TRADE_FILTER,
  createTradeFilterEntries,
} from '../trading/schemas.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotTrade } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
  PaginationRequest,
} from '../../types/index.js'

/** Needs a market, a subaccount, an account or a `cid`. */
export type ListSpotTradesRequest = Omit<
  PaginationRequest,
  'limit' | 'reverse'
> & {
  /** Items per page, at most `1000`. Defaults to `100`. */
  readonly limit?: number
  readonly marketId?: string
  /** In any of these markets. */
  readonly marketIds?: readonly string[]
  readonly subaccountId?: string
  /** Of any of these subaccounts. */
  readonly subaccountIds?: readonly string[]
  /** Of any subaccount of this `inj1` or `0x` address. */
  readonly accountAddress?: string
  readonly direction?: SpotSide
  readonly executionSide?: SpotExecutionSide
  /** The id that the client gave the order. */
  readonly cid?: string
}

const MAX_LIMIT = 1_000

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createTradeFilterEntries(),
      ...createOffsetPaginationEntries(MAX_LIMIT),
      direction: v.optional(v.picklist(Object.values(SpotSide))),
      executionSide: v.optional(v.picklist(Object.values(SpotExecutionSide))),
    }),
    v.forward(
      v.check((filter) => hasTradeFilter(filter), MISSING_TRADE_FILTER),
      ['marketId'],
    ),
  )

export type ListSpotTradesError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const ListSpotTradesError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Lists the spot trades of a market, a subaccount, an account or a `cid`, the
 * newest first. Each side of a trade is an item of its own. A trade can show up
 * on two pages when there are new ones in between.
 *
 * @example
 * ```ts
 * const trades = listTrades(client, {
 *   marketId: '0x...',
 *   executionSide: 'taker',
 * })
 * const { items } = await trades.firstPage()
 * ```
 *
 * @throws {@link ListSpotTradesError}
 */
export const listTrades = (
  context: TransportContext,
  request: ListSpotTradesRequest,
  options?: RequestOptions,
): Paginated<SpotTrade> => {
  const { cursor, marketId, marketIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const query = { ...filters, ...toMarketIdsInput({ marketId, marketIds }) }
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveSpotExchangeRPCClient(
    internals.transports.indexer,
  )

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'spot.listTrades',
    fetchItems: async (page) => {
      const message = TradesRequest.create({ ...query, ...page })
      const { trades } = await executeGrpcRead(
        (rpcOptions) => client.trades(message, rpcOptions).response,
        resolveReadOptions(internals, options),
      )

      return trades
    },
    normalize: (items) =>
      normalizeKnownMarketItems(
        context,
        { items, markets: spotMarkets, normalize: toSpotTrade },
        options,
      ),
  })
}
