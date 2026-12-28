import * as v from 'valibot'
import { MARKET } from './derivatives-service.js'
import { toDerivativeMarket } from './normalize.js'
import { DerivativesReadError } from './readErrors.js'
import { parseUserInput } from '../../errors/index.js'
import { callIndexer } from '../trading/callIndexer.js'
import { createMarketIdSchema } from '../trading/schemas.js'
import { isUnknownMarket } from '../trading/isUnknownMarket.js'
import type { DerivativeMarket } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchDerivativeMarketRequest = {
  readonly marketId: string
}

const createRequestSchema = () => v.object({ marketId: createMarketIdSchema() })

export type FetchDerivativeMarketError = DerivativesReadError

export const FetchDerivativeMarketError = DerivativesReadError

/**
 * Fetches a perpetual or expiry market, or `undefined` when there is none with
 * this id, or when the decimals of its quote token are not known. Prices, tick
 * sizes and the minimum notional are human-readable.
 *
 * @example
 * ```ts
 * const market = await fetchMarket(client, { marketId: '0x...' })
 *
 * console.log(market?.ticker, market?.minPriceTickSize)
 * ```
 *
 * @throws {@link FetchDerivativeMarketError}
 */
export const fetchMarket = async (
  context: TransportContext,
  request: FetchDerivativeMarketRequest,
  options?: RequestOptions,
): Promise<DerivativeMarket | undefined> => {
  const input = parseUserInput(createRequestSchema(), request)

  try {
    const { market } = await callIndexer(context, MARKET, input, options)

    return market && toDerivativeMarket(market)
  } catch (error) {
    if (isUnknownMarket(error)) {
      return undefined
    }

    throw error
  }
}
