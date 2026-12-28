import { fetchMarket } from './fetchMarket.js'
import { fetchMarkets } from './fetchMarkets.js'
import { DerivativeMarketStatusFilter } from './types.js'
import { createMarketCache } from '../trading/marketCache.js'

export const derivativeMarkets = /* @__PURE__ */ createMarketCache({
  kind: 'derivative',
  fetchMarket,
  fetchMarkets: (context, options) =>
    fetchMarkets(
      context,
      { marketStatuses: Object.values(DerivativeMarketStatusFilter) },
      options,
    ),
})
