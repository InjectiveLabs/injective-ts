import { derivativeMarkets } from './marketCache.js'
import { ORDERBOOK } from './derivatives-service.js'
import { parseUserInput } from '../../errors/index.js'
import { toDerivativeOrderbook } from './normalize.js'
import { DerivativesReadError } from './readErrors.js'
import { callIndexer } from '../trading/callIndexer.js'
import { createOrderbookRequestSchema } from '../trading/schemas.js'
import type { DerivativeOrderbook } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchDerivativeOrderbookRequest = {
  readonly marketId: string
  /** Price levels per side. All of them when omitted. */
  readonly depth?: number
}

export type FetchDerivativeOrderbookError = DerivativesReadError

export const FetchDerivativeOrderbookError = DerivativesReadError

/**
 * Fetches the open buy and sell orders of a market by price level, with
 * human-readable prices and quantities.
 *
 * @example
 * ```ts
 * const { buys, sells } = await fetchOrderbook(client, {
 *   marketId: '0x...',
 *   depth: 10,
 * })
 * ```
 *
 * @throws {@link FetchDerivativeOrderbookError}
 */
export const fetchOrderbook = async (
  context: TransportContext,
  request: FetchDerivativeOrderbookRequest,
  options?: RequestOptions,
): Promise<DerivativeOrderbook> => {
  const input = parseUserInput(createOrderbookRequestSchema(), request)
  const [market, { orderbook }] = await Promise.all([
    derivativeMarkets.get(context, input.marketId, options),
    callIndexer(context, ORDERBOOK, input, options),
  ])

  return toDerivativeOrderbook(orderbook, market)
}
