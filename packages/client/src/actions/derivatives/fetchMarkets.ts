import * as v from 'valibot'
import { createDenomSchema } from '../schemas.js'
import { MARKETS } from './derivatives-service.js'
import { toDerivativeMarket } from './normalize.js'
import { parseUserInput } from '../../errors/index.js'
import { DerivativesReadError } from './readErrors.js'
import { callIndexer } from '../trading/callIndexer.js'
import { DerivativeMarketStatusFilter } from './types.js'
import type { DerivativeMarket } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchDerivativeMarketsRequest = {
  /** Defaults to `active`. */
  readonly marketStatus?: DerivativeMarketStatusFilter
  readonly quoteDenom?: string
}

const createRequestSchema = () =>
  v.object({
    quoteDenom: v.optional(createDenomSchema()),
    marketStatus: v.optional(
      v.picklist(Object.values(DerivativeMarketStatusFilter)),
      DerivativeMarketStatusFilter.active,
    ),
  })

export type FetchDerivativeMarketsError = DerivativesReadError

export const FetchDerivativeMarketsError = DerivativesReadError

/**
 * Fetches every perpetual and expiry market with a status, by default the
 * active ones. Prices, tick sizes and minimum notionals are human-readable.
 * Leaves out the markets of quote tokens whose decimals are not known.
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
  const input = parseUserInput(createRequestSchema(), request)
  const { markets } = await callIndexer(context, MARKETS, input, options)

  return markets.flatMap((market) => toDerivativeMarket(market) ?? [])
}
