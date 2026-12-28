import * as v from 'valibot'
import { FundingRatesRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { toFundingRate } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { createMarketIdSchema } from '../trading/schemas.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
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
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveDerivativeExchangeRPCClient(
    internals.transports.indexer,
  )

  return paginateByOffset(context, {
    query,
    cursor,
    method: 'derivatives.listFundingRates',
    fetchItems: async (page) => {
      const message = FundingRatesRequest.create({ ...page, marketId })
      const { fundingRates } = await executeGrpcRead(
        (rpcOptions) => client.fundingRates(message, rpcOptions).response,
        resolveReadOptions(internals, options),
      )

      return fundingRates
    },
    normalize: async (items) => items.map(toFundingRate),
  })
}
