import * as v from 'valibot'
import { MARKET } from './spot-service.js'
import { toSpotMarket } from './normalize.js'
import { callIndexer } from '../trading/callIndexer.js'
import { createMarketIdSchema } from '../trading/schemas.js'
import { isUnknownMarket } from '../trading/isUnknownMarket.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotMarket } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchSpotMarketRequest = {
  readonly marketId: string
}

const createRequestSchema = () => v.object({ marketId: createMarketIdSchema() })

export type FetchSpotMarketError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSpotMarketError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches a spot market. It is `undefined` when there is no such market, or when
 * the decimals of its tokens are not known.
 *
 * @example
 * ```ts
 * const market = await fetchMarket(client, { marketId: '0x...' })
 *
 * console.log(market?.ticker) // 'INJ/USDT'
 * ```
 *
 * @throws {@link FetchSpotMarketError}
 */
export const fetchMarket = async (
  context: TransportContext,
  request: FetchSpotMarketRequest,
  options?: RequestOptions,
): Promise<SpotMarket | undefined> => {
  const input = parseUserInput(createRequestSchema(), request)

  try {
    const { market } = await callIndexer(context, MARKET, input, options)

    return market && toSpotMarket(market)
  } catch (error) {
    if (isUnknownMarket(error)) {
      return undefined
    }

    throw error
  }
}
