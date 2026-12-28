import { StreamOrderbookUpdateRequest } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb'
import { InjectiveSpotExchangeRPCClient } from '@injectivelabs/indexer-proto-ts-v2/generated/injective_spot_exchange_rpc_pb.client'
import { spotMarkets } from './marketCache.js'
import { fetchOrderbook } from './fetchOrderbook.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import { assertSubscribeOptions } from '../schemas.js'
import { toSpotOrderbookUpdate } from './normalize.js'
import { syncOrderbook } from '../trading/syncOrderbook.js'
import { createOrderbookRequestSchema } from '../trading/schemas.js'
import {
  StreamError,
  TimeoutError,
  makeErrorGuard,
  parseUserInput,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
} from '../../errors/index.js'
import type { SpotOrderbook } from './types.js'
import type {
  Subscription,
  SubscribeOptions,
  TransportContext,
} from '../../types/index.js'

export type SubscribeSpotOrderbookRequest = {
  readonly marketId: string
  /** Price levels per side. All of them when omitted. */
  readonly depth?: number
}

export type SubscribeSpotOrderbookError =
  | StreamError
  | TimeoutError
  | ValidationError
  | GrpcTransportError
  | UnexpectedResponseError

export const SubscribeSpotOrderbookError = /* @__PURE__ */ makeErrorGuard(
  StreamError,
  TimeoutError,
  ValidationError,
  GrpcTransportError,
  UnexpectedResponseError,
)

/**
 * Subscribes to the orderbook of a spot market. Each item is the whole
 * orderbook, up to `depth`. It is loaded again when updates were missed.
 *
 * @example
 * ```ts
 * const orderbooks = subscribeOrderbook(client, {
 *   marketId: '0x...',
 *   depth: 1,
 * })
 *
 * for await (const { buys, sells } of orderbooks) {
 *   console.log(buys[0]?.price, sells[0]?.price)
 * }
 * ```
 *
 * @throws {@link SubscribeSpotOrderbookError}
 */
export const subscribeOrderbook = (
  context: TransportContext,
  request: SubscribeSpotOrderbookRequest,
  options?: SubscribeOptions,
): Subscription<SpotOrderbook> => {
  assertSubscribeOptions(options)

  const { depth, marketId } = parseUserInput(
    createOrderbookRequestSchema(),
    request,
  )
  const client = new InjectiveSpotExchangeRPCClient(
    context[CLIENT_INTERNAL].transports.indexer,
  )
  const message = StreamOrderbookUpdateRequest.create({ marketIds: [marketId] })

  return syncOrderbook(
    context,
    {
      depth,
      marketId,
      markets: spotMarkets,
      fetchSnapshot: fetchOrderbook,
      openStream: (rpcOptions) =>
        client.streamOrderbookUpdate(message, rpcOptions),
      toUpdate: toSpotOrderbookUpdate,
    },
    options,
  )
}
