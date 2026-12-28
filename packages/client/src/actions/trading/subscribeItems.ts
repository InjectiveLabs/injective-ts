import { retryTransient } from './retryTransient.js'
import {
  createAsyncSubscription,
  createGrpcStreamSubscription,
} from '../../transport/index.js'
import type { OpenGrpcStream } from '../../transport/index.js'
import type { MarketItem, MarketCache } from './marketCache.js'
import type {
  Subscription,
  SubscribeOptions,
  TransportContext,
} from '../../types/index.js'

export type SubscribeItemsParams<
  O extends object,
  Item extends MarketItem,
  Market,
  T,
> = {
  readonly markets: MarketCache<Market>
  readonly openStream: OpenGrpcStream<O>
  readonly select: (frame: O) => Item | undefined
  readonly normalize: (item: Item, market: Market) => T
}

/** The server does not apply every filter to a stream, so check them here. */
export const isIncluded = (
  ids: readonly string[] | undefined,
  id: string,
): boolean => !ids || ids.includes(id)

export const subscribeItems = <
  O extends object,
  Item extends MarketItem,
  Market,
  T,
>(
  context: TransportContext,
  {
    select,
    markets,
    normalize,
    openStream,
  }: SubscribeItemsParams<O, Item, Market, T>,
  options: SubscribeOptions = {},
): Subscription<T> =>
  createAsyncSubscription(async (emit, signal) => {
    const { headers, maxReconnectAttempts } = options
    const items = createGrpcStreamSubscription({
      map: select,
      openStream,
      options: { ...options, signal },
    })

    for await (const item of items) {
      const market = await retryTransient(
        () => markets.find(context, item.marketId, { signal, headers }),
        { signal, maxReconnectAttempts },
      )

      if (!market) {
        continue
      }

      emit(normalize(item, market))
    }
  }, options)
