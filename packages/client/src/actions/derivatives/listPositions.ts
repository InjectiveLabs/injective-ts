import * as v from 'valibot'
import { derivativeMarkets } from './marketCache.js'
import { POSITIONS } from './derivatives-service.js'
import { toDerivativePosition } from './normalize.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { callIndexer } from '../trading/callIndexer.js'
import { DerivativePositionDirection } from './types.js'
import { normalizeKnownMarketItems } from '../trading/marketCache.js'
import {
  paginateByOffset,
  createOffsetPaginationEntries,
} from '../trading/offsetPagination.js'
import {
  toMarketIds,
  createSubaccountIdSchema,
  createMarketFilterEntries,
} from '../trading/schemas.js'
import type { DerivativePosition } from './types.js'
import type { MarketFilter } from '../trading/schemas.js'
import type {
  Paginated,
  RequestOptions,
  TransportContext,
} from '../../types/index.js'

export type ListPositionsRequest = MarketFilter & {
  readonly subaccountId?: string
  readonly direction?: DerivativePositionDirection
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
    subaccountId: v.optional(createSubaccountIdSchema()),
    direction: v.optional(
      v.picklist(Object.values(DerivativePositionDirection)),
    ),
  })

export type ListPositionsError = DerivativesReadError

export const ListPositionsError = DerivativesReadError

/**
 * Lists open positions with human-readable prices and margins. Pages move along
 * when positions are opened or closed in the meantime.
 *
 * @example
 * ```ts
 * const positions = listPositions(client, { subaccountId: '0x...' })
 *
 * for await (const { items } of positions) {
 *   console.log(items)
 * }
 * ```
 *
 * @throws {@link ListPositionsError}
 */
export const listPositions = (
  context: TransportContext,
  request: ListPositionsRequest = {},
  options?: RequestOptions,
): Paginated<DerivativePosition> => {
  const { cursor, marketId, marketIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const query = { ...filters, marketIds: toMarketIds({ marketId, marketIds }) }

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'derivatives.listPositions',
    fetchItems: async (page) => {
      const { positions } = await callIndexer(
        context,
        POSITIONS,
        { ...query, ...page },
        options,
      )

      return positions
    },
    normalize: (items) =>
      normalizeKnownMarketItems(
        context,
        { items, normalize: toDerivativePosition, markets: derivativeMarkets },
        options,
      ),
  })
}
