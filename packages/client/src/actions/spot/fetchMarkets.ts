import * as v from 'valibot'
import { MarketsRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import { toSpotMarket } from './normalize.js'
import { createDenomSchema } from '../schemas.js'
import { SpotMarketStatusFilter } from './types.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { executeGrpcRead, resolveReadOptions } from '../../transport/index.js'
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
  /** Defaults to `active`. Has no effect together with `marketStatuses`. */
  readonly marketStatus?: SpotMarketStatusFilter
  /** With any of these statuses. */
  readonly marketStatuses?: readonly SpotMarketStatusFilter[]
  readonly baseDenom?: string
  readonly quoteDenom?: string
}

const createRequestSchema = () =>
  v.object({
    marketStatus: v.optional(v.picklist(Object.values(SpotMarketStatusFilter))),
    marketStatuses: v.optional(
      v.pipe(
        v.array(v.picklist(Object.values(SpotMarketStatusFilter))),
        v.nonEmpty('Expected at least one status'),
      ),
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
 * Fetches every spot market with one of the given statuses, the active ones by
 * default. Leaves out those with tokens whose decimals are not known.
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
  const { marketStatus, marketStatuses, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const internals = context[CLIENT_INTERNAL]
  const client = new InjectiveSpotExchangeRPCClient(
    internals.transports.indexer,
  )
  const message = MarketsRequest.create({
    ...filters,
    marketStatuses,
    marketStatus: marketStatuses
      ? undefined
      : (marketStatus ?? SpotMarketStatusFilter.active),
  })
  const { markets } = await executeGrpcRead(
    (rpcOptions) => client.markets(message, rpcOptions).response,
    resolveReadOptions(internals, options),
  )

  return markets.flatMap((market) => toSpotMarket(market) ?? [])
}
