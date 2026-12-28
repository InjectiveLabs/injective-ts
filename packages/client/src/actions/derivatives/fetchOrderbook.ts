import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import {
  OrderbookV2Request,
  OrderbookV2Response,
} from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { derivativeMarkets } from './marketCache.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { toDerivativeOrderbook } from './normalize.js'
import { DerivativesReadError } from './readErrors.js'
import { isNotFound, parseUserInput } from '../../errors/index.js'
import { createOrderbookRequestSchema } from '../trading/schemas.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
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
 * human-readable prices and quantities. There are none, at sequence `0n`, for a
 * market without any orders yet.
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
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveDerivativeExchangeRPCClient(
    internals.transports.indexer,
  )
  const message = OrderbookV2Request.create(input)
  const [market, { orderbook }] = await Promise.all([
    derivativeMarkets.get(context, input.marketId, options),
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

  return toDerivativeOrderbook(orderbook, market)
}
