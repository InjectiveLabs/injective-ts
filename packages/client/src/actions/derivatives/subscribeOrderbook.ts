import { toOrderbookUpdate } from './normalize.js'
import { derivativeMarkets } from './marketCache.js'
import { fetchOrderbook } from './fetchOrderbook.js'
import { assertSubscribeOptions } from '../schemas.js'
import { parseUserInput } from '../../errors/index.js'
import { syncOrderbook } from '../trading/syncOrderbook.js'
import { ORDERBOOK_UPDATES } from './derivatives-service.js'
import { DerivativesStreamError } from './subscriptionErrors.js'
import { createOrderbookRequestSchema } from '../trading/schemas.js'
import type { DerivativeOrderbook } from './types.js'
import type {
  Subscription,
  SubscribeOptions,
  TransportContext,
} from '../../types/index.js'

export type SubscribeDerivativeOrderbookRequest = {
  readonly marketId: string
  /** Price levels per side. All of them when omitted. */
  readonly depth?: number
}

export type SubscribeDerivativeOrderbookError = DerivativesStreamError

export const SubscribeDerivativeOrderbookError = DerivativesStreamError

/**
 * Subscribes to the orderbook of a market. Each item is the whole orderbook, up
 * to `depth`. It is loaded again when updates were missed.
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
 * @throws {@link SubscribeDerivativeOrderbookError}
 */
export const subscribeOrderbook = (
  context: TransportContext,
  request: SubscribeDerivativeOrderbookRequest,
  options?: SubscribeOptions,
): Subscription<DerivativeOrderbook> => {
  assertSubscribeOptions(options)

  const { depth, marketId } = parseUserInput(
    createOrderbookRequestSchema(),
    request,
  )

  return syncOrderbook(
    context,
    {
      depth,
      marketId,
      method: ORDERBOOK_UPDATES,
      markets: derivativeMarkets,
      toUpdate: toOrderbookUpdate,
      fetchSnapshot: fetchOrderbook,
    },
    options,
  )
}
