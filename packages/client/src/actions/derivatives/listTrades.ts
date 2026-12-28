import * as v from 'valibot'
import { TRADES } from './derivatives-service.js'
import { toDerivativeTrade } from './normalize.js'
import { derivativeMarkets } from './marketCache.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { callIndexer } from '../trading/callIndexer.js'
import { normalizeKnownMarketItems } from '../trading/marketCache.js'
import { DerivativeOrderSide, DerivativeExecutionSide } from './types.js'
import {
  paginateByOffset,
  createOffsetPaginationEntries,
} from '../trading/offsetPagination.js'
import {
  toMarketIds,
  hasTradeFilter,
  MISSING_TRADE_FILTER,
  createTradeFilterEntries,
} from '../trading/schemas.js'
import type { DerivativeTrade } from './types.js'
import type { MarketFilter } from '../trading/schemas.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

/** Needs a market, a subaccount or an account. */
export type ListDerivativeTradesRequest = MarketFilter & {
  readonly subaccountId?: string
  /** Several subaccounts. Merged with `subaccountId`. */
  readonly subaccountIds?: readonly string[]
  readonly direction?: DerivativeOrderSide
  readonly executionSide?: DerivativeExecutionSide
  /** The client order id. */
  readonly cid?: string
  /** An `inj1` or `0x` address. */
  readonly accountAddress?: string
  /** Items per page, at most `1000`. Defaults to `100`. */
  readonly limit?: number
  /** A page's `nextCursor`, to resume from. */
  readonly cursor?: string
}

const MAX_LIMIT = 1_000

const createRequestSchema = () =>
  v.pipe(
    v.object({
      ...createTradeFilterEntries(),
      ...createOffsetPaginationEntries(MAX_LIMIT),
      direction: v.optional(v.picklist(Object.values(DerivativeOrderSide))),
      executionSide: v.optional(
        v.picklist(Object.values(DerivativeExecutionSide)),
      ),
    }),
    v.forward(
      v.check((filter) => hasTradeFilter(filter), MISSING_TRADE_FILTER),
      ['marketId'],
    ),
  )

export type ListDerivativeTradesError = DerivativesReadError

export const ListDerivativeTradesError = DerivativesReadError

/**
 * Lists trades from the newest to the oldest, with human-readable prices and
 * amounts. Needs at least a market, a subaccount or an account.
 *
 * @example
 * ```ts
 * const trades = listTrades(client, { marketId: '0x...', limit: 50 })
 * const { items } = await trades.firstPage()
 * ```
 *
 * @throws {@link ListDerivativeTradesError}
 */
export const listTrades = (
  context: TransportContext,
  request: ListDerivativeTradesRequest,
  options?: RequestOptions,
): Paginated<DerivativeTrade> => {
  const {
    cursor,
    marketId,
    marketIds,
    subaccountId,
    subaccountIds = [],
    ...filters
  } = parseUserInput(createRequestSchema(), request)
  const query = {
    ...filters,
    marketIds: toMarketIds({ marketId, marketIds }),
    subaccountIds: [
      ...new Set([...(subaccountId ? [subaccountId] : []), ...subaccountIds]),
    ],
  }

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'derivatives.listTrades',
    fetchItems: async (page) => {
      const { trades } = await callIndexer(
        context,
        TRADES,
        { ...query, ...page },
        options,
      )

      return trades
    },
    normalize: (items) =>
      normalizeKnownMarketItems(
        context,
        { items, normalize: toDerivativeTrade, markets: derivativeMarkets },
        options,
      ),
  })
}
