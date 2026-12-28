import * as v from 'valibot'
import { StreamTradesRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import { toSpotTrade } from './normalize.js'
import { spotMarkets } from './marketCache.js'
import { toMarketIdsInput } from './marketIds.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { assertSubscribeOptions } from '../schemas.js'
import { SpotSide, SpotExecutionSide } from './types.js'
import { isIncluded, subscribeItems } from '../trading/subscribeItems.js'
import {
  createIdListSchema,
  createMarketIdSchema,
  createSubaccountIdSchema,
} from '../trading/schemas.js'
import {
  StreamError,
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotTrade } from './types.js'
import type {
  Subscription,
  TransportContext,
  SubscribeOptions,
} from '../../types/index.js'

export type SubscribeSpotTradesRequest = {
  /** In any of these markets. In every market when omitted. */
  readonly marketIds?: readonly string[]
  /** Of any of these subaccounts. Of everyone when omitted. */
  readonly subaccountIds?: readonly string[]
  readonly executionSide?: SpotExecutionSide
  readonly direction?: SpotSide
}

const createRequestSchema = () =>
  v.object({
    direction: v.optional(v.picklist(Object.values(SpotSide))),
    marketIds: v.optional(createIdListSchema(createMarketIdSchema())),
    executionSide: v.optional(v.picklist(Object.values(SpotExecutionSide))),
    subaccountIds: v.optional(createIdListSchema(createSubaccountIdSchema())),
  })

export type SubscribeSpotTradesError =
  | StreamError
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const SubscribeSpotTradesError = /* @__PURE__ */ makeErrorGuard(
  StreamError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Subscribes to spot trades. Each side of a trade is an item of its own: pass
 * `executionSide: 'taker'` to see every trade once.
 *
 * @example
 * ```ts
 * const trades = subscribeTrades(client, {
 *   marketIds: ['0x...'],
 *   executionSide: 'taker',
 * })
 *
 * for await (const { price, quantity } of trades) {
 *   console.log(price, quantity)
 * }
 * ```
 *
 * @throws {@link SubscribeSpotTradesError}
 */
export const subscribeTrades = (
  context: TransportContext,
  request: SubscribeSpotTradesRequest = {},
  options?: SubscribeOptions,
): Subscription<SpotTrade> => {
  assertSubscribeOptions(options)

  const { marketIds, subaccountIds, ...filters } = parseUserInput(
    createRequestSchema(),
    request,
  )
  const client = new InjectiveSpotExchangeRPCClient(
    context[CLIENT_INTERNAL].transports.indexer,
  )
  const message = StreamTradesRequest.create({
    ...filters,
    ...toMarketIdsInput({ marketIds }),
    ...(subaccountIds && { subaccountIds }),
  })

  return subscribeItems(
    context,
    {
      markets: spotMarkets,
      openStream: (rpcOptions) => client.streamTrades(message, rpcOptions),
      normalize: toSpotTrade,
      select: ({ trade }) =>
        trade &&
        isIncluded(marketIds, trade.marketId) &&
        isIncluded(subaccountIds, trade.subaccountId)
          ? trade
          : undefined,
    },
    options,
  )
}
