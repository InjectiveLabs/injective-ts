import { toMarketIds } from '../trading/schemas.js'
import type { MarketFilter } from '../trading/schemas.js'

export type MarketIdsInput = {
  marketId: string
  marketIds: string[]
}

/** A single market has its own field, which is the one that always works. */
export const toMarketIdsInput = (filter: MarketFilter): MarketIdsInput => {
  const marketIds = toMarketIds(filter)
  const [marketId = ''] = marketIds

  return marketIds.length > 1
    ? { marketId: '', marketIds }
    : { marketId, marketIds: [] }
}
