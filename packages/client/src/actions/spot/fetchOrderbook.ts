import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import {
  OrderbookV2Request,
  OrderbookV2Response,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { spotMarkets } from './marketCache.js'
import { toSpotOrderbook } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { createOrderbookRequestSchema } from '../trading/schemas.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
import {
  isNotFound,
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
 * quantities. It is empty, at sequence `0n`, for a market without any orders yet.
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
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveSpotExchangeRPCClient(
    internals.transports.indexer,
  )
  const message = OrderbookV2Request.create(input)
  const [market, { orderbook }] = await Promise.all([
    spotMarkets.get(context, input.marketId, options),
    executeGrpcRead(
      (rpcOptions) => client.orderbookV2(message, rpcOptions).response,
      resolveReadOptions(internals, options),
    ).catch((error: unknown) => {
      if (!isNotFound(error)) {
        throw error
      }

      // A market has no orderbook on the server until its first order.
      return OrderbookV2Response.create({
        orderbook: { sequence: 0n, buys: [], sells: [] },
      })
    }),
  ])

  if (!orderbook) {
    throw new UnexpectedResponseError('The server returned no orderbook')
  }

  return toSpotOrderbook(orderbook, market)
}
