import * as v from 'valibot'
import { PositionsV2Request } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { derivativeMarkets } from './marketCache.js'
import { toDerivativePosition } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { DerivativePositionDirection } from './types.js'
import { normalizeKnownMarketItems } from '../trading/marketCache.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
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
 * Lists open positions with human-readable prices and margins, in no particular
 * order. Pages move along when positions are opened or closed in the meantime.
 * Leaves out positions in unsupported market types, such as binary options.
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
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveDerivativeExchangeRPCClient(
    internals.transports.indexer,
  )

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'derivatives.listPositions',
    fetchItems: async (page) => {
      const message = PositionsV2Request.create({ ...query, ...page })
      const { positions } = await executeGrpcRead(
        (rpcOptions) => client.positionsV2(message, rpcOptions).response,
        resolveReadOptions(internals, options),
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
