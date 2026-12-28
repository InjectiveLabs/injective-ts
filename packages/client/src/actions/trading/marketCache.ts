import { CLIENT_INTERNAL } from '../../types/index.js'
import { withDeadline, throwIfAborted } from '../../tx/async.js'
import { invalid, ValidationError } from '../../errors/index.js'
import type { RpcTransport } from '@protobuf-ts/runtime-rpc'
import type { RequestOptions, TransportContext } from '../../types/index.js'

export type MarketItem = { readonly marketId: string }

export type MarketSource<Market> = {
  readonly kind: 'spot' | 'derivative'
  readonly fetchMarket: (
    context: TransportContext,
    request: MarketItem,
    options?: RequestOptions,
  ) => Promise<Market | undefined>
  /** Of every status, so that a paused market needs no request of its own. */
  readonly fetchMarkets: (
    context: TransportContext,
    options?: RequestOptions,
  ) => Promise<readonly Market[]>
}

export type MarketCache<Market> = {
  get(
    context: TransportContext,
    marketId: string,
    options?: RequestOptions,
  ): Promise<Market>
  find(
    context: TransportContext,
    marketId: string,
    options?: RequestOptions,
  ): Promise<Market | undefined>
  preload(
    context: TransportContext,
    marketIds: readonly string[],
    options?: RequestOptions,
  ): Promise<void>
  invalidate(context: TransportContext, marketIds: readonly string[]): void
}

export type KnownMarketItemsParams<Item extends MarketItem, Market, T> = {
  readonly markets: MarketCache<Market>
  readonly items: readonly Item[]
  readonly normalize: (item: Item, market: Market) => T
}

const toSharedLoadOptions = (
  context: TransportContext,
  { signal: _signal, timeout, ...options }: RequestOptions,
): RequestOptions => {
  const { timeout: defaultTimeout } = context[CLIENT_INTERNAL]

  return timeout !== undefined &&
    defaultTimeout !== undefined &&
    timeout > defaultTimeout
    ? { ...options, timeout }
    : options
}

export const createMarketCache = <Market extends MarketItem>({
  kind,
  fetchMarket,
  fetchMarkets,
}: MarketSource<Market>): MarketCache<Market> => {
  const entriesByTransport = new WeakMap<
    RpcTransport,
    Map<string, Promise<Market | undefined>>
  >()

  const getEntries = (context: TransportContext) => {
    const { indexer } = context[CLIENT_INTERNAL].transports
    const entries = entriesByTransport.get(indexer) ?? new Map()

    entriesByTransport.set(indexer, entries)

    return entries
  }

  /** Also remembers that a market is unknown, but never a failed request. */
  const load = async (
    context: TransportContext,
    marketId: string,
    options: RequestOptions = {},
  ): Promise<Market | undefined> => {
    throwIfAborted(options.signal)

    const entries = getEntries(context)
    const cached = entries.get(marketId)

    if (cached) {
      return withDeadline(cached, options)
    }

    const loading = fetchMarket(
      context,
      { marketId },
      toSharedLoadOptions(context, options),
    )

    entries.set(marketId, loading)
    loading.catch(() => {
      if (entries.get(marketId) === loading) {
        entries.delete(marketId)
      }
    })

    return withDeadline(loading, options)
  }

  return {
    find: async (context, marketId, options) => {
      try {
        return await load(context, marketId, options)
      } catch (error) {
        if (error instanceof ValidationError) {
          return undefined
        }

        throw error
      }
    },
    get: async (context, marketId, options) => {
      const market = await load(context, marketId, options)

      if (!market) {
        throw invalid('marketId', `Unknown ${kind} market ${marketId}`)
      }

      return market
    },
    preload: async (context, marketIds, options) => {
      const entries = getEntries(context)
      const missing = new Set(
        marketIds.filter((marketId) => !entries.has(marketId)),
      )

      if (missing.size < 2) {
        return
      }

      for (const market of await fetchMarkets(context, options)) {
        entries.set(market.marketId, Promise.resolve(market))
      }
    },
    invalidate: (context, marketIds) => {
      const entries = getEntries(context)

      marketIds.forEach((marketId) => entries.delete(marketId))
    },
  }
}

export const normalizeKnownMarketItems = async <
  Item extends MarketItem,
  Market,
  T,
>(
  context: TransportContext,
  { items, markets, normalize }: KnownMarketItemsParams<Item, Market, T>,
  options?: RequestOptions,
): Promise<T[]> => {
  const marketIds = [...new Set(items.map(({ marketId }) => marketId))]

  await markets.preload(context, marketIds, options)

  const found = new Map(
    await Promise.all(
      marketIds.map(
        async (marketId) =>
          [marketId, await markets.find(context, marketId, options)] as const,
      ),
    ),
  )

  return items.flatMap((item) => {
    const market = found.get(item.marketId)

    return market ? [normalize(item, market)] : []
  })
}
