import * as v from 'valibot'
import { MarketRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb'
import { InjectiveDerivativeExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_derivative_exchange_rpc_pb.client'
import { toDerivativeMarket } from './normalize.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { DerivativesReadError } from './readErrors.js'
import { parseUserInput } from '../../errors/index.js'
import { createMarketIdSchema } from '../trading/schemas.js'
import { isUnknownMarket } from '../trading/isUnknownMarket.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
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
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveDerivativeExchangeRPCClient(
    internals.transports.indexer,
  )
  const message = MarketRequest.create(input)

  try {
    const { market } = await executeGrpcRead(
      (rpcOptions) => client.market(message, rpcOptions).response,
      resolveReadOptions(internals, options),
    )

    return market && toDerivativeMarket(market)
  } catch (error) {
    if (isUnknownMarket(error)) {
      return undefined
    }

    throw error
  }
}
