import * as v from 'valibot'
import { MARKETS } from './spot-service.js'
import { toSpotMarket } from './normalize.js'
import { createDenomSchema } from '../schemas.js'
import { SpotMarketStatusFilter } from './types.js'
import { callIndexer } from '../trading/callIndexer.js'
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

export type FetchSpotMarketsRequest = {
  /** Defaults to `active`. */
  readonly marketStatus?: SpotMarketStatusFilter
  readonly baseDenom?: string
  readonly quoteDenom?: string
}

const createRequestSchema = () =>
  v.object({
    marketStatus: v.optional(
      v.picklist(Object.values(SpotMarketStatusFilter)),
      SpotMarketStatusFilter.active,
    ),
    baseDenom: v.optional(createDenomSchema()),
    quoteDenom: v.optional(createDenomSchema()),
  })

export type FetchSpotMarketsError =
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const FetchSpotMarketsError = /* @__PURE__ */ makeErrorGuard(
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Fetches every spot market with a status, the active ones by default. Leaves
 * out those with tokens whose decimals are not known.
 *
 * @example
 * ```ts
 * const markets = await fetchMarkets(client, { baseDenom: 'inj' })
 * ```
 *
 * @throws {@link FetchSpotMarketsError}
 */
export const fetchMarkets = async (
  context: TransportContext,
  request: FetchSpotMarketsRequest = {},
  options?: RequestOptions,
): Promise<readonly SpotMarket[]> => {
  const input = parseUserInput(createRequestSchema(), request)
  const { markets } = await callIndexer(context, MARKETS, input, options)

  return markets.flatMap((market) => toSpotMarket(market) ?? [])
}
