import { OrderbookV2Request } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { derivativeMarkets } from './marketCache.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { parseUserInput } from '../../errors/index.js'
import { toDerivativeOrderbook } from './normalize.js'
import { DerivativesReadError } from './readErrors.js'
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
    ),
  ])

  return toDerivativeOrderbook(orderbook, market)
}
