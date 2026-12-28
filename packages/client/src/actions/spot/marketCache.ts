import { fetchMarket } from './fetchMarket.js'
import { fetchMarkets } from './fetchMarkets.js'
import { SpotMarketStatusFilter } from './types.js'
import { createMarketCache } from '../trading/marketCache.js'

export const spotMarkets = /* @__PURE__ */ createMarketCache({
  kind: 'spot',
  fetchMarket,
  fetchMarkets: (context, options) =>
    fetchMarkets(
      context,
      { marketStatuses: Object.values(SpotMarketStatusFilter) },
      options,
    ),
})
