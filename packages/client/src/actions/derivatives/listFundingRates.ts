import * as v from 'valibot'
import { toFundingRate } from './normalize.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { callIndexer } from '../trading/callIndexer.js'
import { FUNDING_RATES } from './derivatives-service.js'
import { createMarketIdSchema } from '../trading/schemas.js'
import {
  paginateByOffset,
  createOffsetPaginationEntries,
} from '../trading/offsetPagination.js'
import type { FundingRate } from './types.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type ListFundingRatesRequest = {
  readonly marketId: string
  /** Items per page, at most `500`. Defaults to `100`. */
  readonly limit?: number
  /** A page's `nextCursor`, to resume from. */
  readonly cursor?: string
}

const MAX_LIMIT = 500

const createRequestSchema = () =>
  v.object({
    ...createOffsetPaginationEntries(MAX_LIMIT),
    marketId: createMarketIdSchema(),
  })

export type ListFundingRatesError = DerivativesReadError

export const ListFundingRatesError = DerivativesReadError

/**
 * Lists the past funding rates of a perpetual market, from the newest to the
 * oldest.
 *
 * @example
 * ```ts
 * const rates = listFundingRates(client, { marketId: '0x...', limit: 24 })
 * const { items } = await rates.firstPage()
 * ```
 *
 * @throws {@link ListFundingRatesError}
 */
export const listFundingRates = (
  context: TransportContext,
  request: ListFundingRatesRequest,
  options?: RequestOptions,
): Paginated<FundingRate> => {
  const { cursor, ...query } = parseUserInput(createRequestSchema(), request)
  const { marketId } = query

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'derivatives.listFundingRates',
    fetchItems: async (page) => {
      const { fundingRates } = await callIndexer(
        context,
        FUNDING_RATES,
        { ...page, marketId },
        options,
      )

      return fundingRates
    },
    normalize: async (items) => items.map(toFundingRate),
  })
}
