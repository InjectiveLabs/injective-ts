import * as v from 'valibot'
import { MarketsRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { createDenomSchema } from '../schemas.js'
import { toDerivativeMarket } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { DerivativeMarketStatusFilter } from './types.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import type { DerivativeMarket } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchDerivativeMarketsRequest = {
  /** Defaults to `active`. Has no effect together with `marketStatuses`. */
  readonly marketStatus?: DerivativeMarketStatusFilter
  /** With any of these statuses. */
  readonly marketStatuses?: readonly DerivativeMarketStatusFilter[]
  readonly quoteDenom?: string
}

const createRequestSchema = () =>
  v.object({
    quoteDenom: v.optional(createDenomSchema()),
    marketStatus: v.optional(
      v.picklist(Object.values(DerivativeMarketStatusFilter)),
    ),
    marketStatuses: v.optional(
      v.pipe(
        v.array(v.picklist(Object.values(DerivativeMarketStatusFilter))),
        v.nonEmpty('Expected at least one status'),
      ),
    ),
  })

export type FetchDerivativeMarketsError = DerivativesReadError

export const FetchDerivativeMarketsError = DerivativesReadError

/**
 * Fetches every perpetual and expiry market with one of the given statuses, by
 * default the active ones. Prices, tick sizes and minimum notionals are
 * human-readable. Leaves out the markets of quote tokens whose decimals are not
 * known.
 *
 * @example
 * ```ts
 * const markets = await fetchMarkets(client)
 * const paused = await fetchMarkets(client, { marketStatus: 'paused' })
 * ```
 *
 * @throws {@link FetchDerivativeMarketsError}
 */
export const fetchMarkets = async (
  context: TransportContext,
  request: FetchDerivativeMarketsRequest = {},
  options?: RequestOptions,
): Promise<readonly DerivativeMarket[]> => {
  const { marketStatus, marketStatuses, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveDerivativeExchangeRPCClient(
    internals.transports.indexer,
  )
  const message = MarketsRequest.create({
    ...filters,
    marketStatuses,
    marketStatus: marketStatuses
      ? undefined
      : (marketStatus ?? DerivativeMarketStatusFilter.active),
  })
  const { markets } = await executeGrpcRead(
    (rpcOptions) => client.markets(message, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  return markets.flatMap((market) => toDerivativeMarket(market) ?? [])
}
