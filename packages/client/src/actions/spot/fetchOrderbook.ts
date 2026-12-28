import { ORDERBOOK } from './spot-service.js'
import { spotMarkets } from './marketCache.js'
import { toSpotOrderbook } from './normalize.js'
import { callIndexer } from '../trading/callIndexer.js'
import { createOrderbookRequestSchema } from '../trading/schemas.js'
import {
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotOrderbook } from './types.js'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type FetchSpotOrderbookRequest = {
  readonly marketId: string
  /** Price levels per side. All of them when omitted. */
  readonly depth?: number
}

export type FetchSpotOrderbookError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSpotOrderbookError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches the orderbook of a spot market, with human-readable prices and
 * quantities.
 *
 * @example
 * ```ts
 * const { buys, sells } = await fetchOrderbook(client, {
 *   marketId: '0x...',
 *   depth: 10,
 * })
 * ```
 *
 * @throws {@link FetchSpotOrderbookError}
 */
export const fetchOrderbook = async (
  context: TransportContext,
  request: FetchSpotOrderbookRequest,
  options?: RequestOptions,
): Promise<SpotOrderbook> => {
  const input = parseUserInput(createOrderbookRequestSchema(), request)
  const [market, { orderbook }] = await Promise.all([
    spotMarkets.get(context, input.marketId, options),
    callIndexer(context, ORDERBOOK, input, options),
  ])

  if (!orderbook) {
    throw new UnexpectedResponseError('The server returned no orderbook')
  }

  return toSpotOrderbook(orderbook, market)
}
