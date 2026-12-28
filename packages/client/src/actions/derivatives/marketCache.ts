import { fetchMarket } from './fetchMarket.js'
import { fetchMarkets } from './fetchMarkets.js'
import { createMarketCache } from '../trading/marketCache.js'

export const derivativeMarkets = /* @__PURE__ */ createMarketCache({
  kind: 'derivative',
  fetchMarket,
  fetchMarkets,
})
