import { createInput } from './callIndexer.js'
import { retryTransient } from './retryTransient.js'
import { CLIENT_INTERNAL } from '../../types/index.js'
import {
  createAsyncSubscription,
  createGrpcStreamSubscription,
} from '../../transport/index.js'
import type { IndexerMethod } from './callIndexer.js'
import type { MarketItem, MarketCache } from './marketCache.js'
import type {
  Subscription,
  SubscribeOptions,
  TransportContext,
} from '../../types/index.js'

export type SubscribeItemsParams<
  I extends object,
  O extends object,
  Item extends MarketItem,
  Market,
  T,
> = {
  readonly markets: MarketCache<Market>
  readonly method: IndexerMethod<I, O>
  readonly input: Partial<I>
  readonly select: (frame: O) => Item | undefined
  readonly normalize: (item: Item, market: Market) => T
}

/** The server does not apply every filter to a stream, so check them here. */
export const isIncluded = (
  ids: readonly string[] | undefined,
  id: string,
): boolean => !ids || ids.includes(id)

export const subscribeItems = <
  I extends object,
  O extends object,
  Item extends MarketItem,
  Market,
  T,
>(
  context: TransportContext,
  {
    input,
    method,
    select,
    markets,
    normalize,
  }: SubscribeItemsParams<I, O, Item, Market, T>,
  options: SubscribeOptions = {},
): Subscription<T> =>
  createAsyncSubscription(async (emit, signal) => {
    const { headers, maxReconnectAttempts } = options
    const items = createGrpcStreamSubscription({
      map: select,
      descriptor: method,
      input: createInput(method, input),
      transport: context[CLIENT_INTERNAL].transports.indexer,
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
