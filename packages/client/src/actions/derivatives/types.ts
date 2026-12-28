import type { Hex } from '../../types/index.js'

export type DerivativeMarketType = 'expiry' | 'unknown' | 'perpetual'

export const DerivativeMarketType = {
  expiry: 'expiry',
  /** A market that is not perpetual and has no expiry data any more. */
  unknown: 'unknown',
  perpetual: 'perpetual',
} as const satisfies Record<DerivativeMarketType, DerivativeMarketType>

export type DerivativeMarketStatusFilter =
  | 'active'
  | 'paused'
  | 'expired'
  | 'suspended'
  | 'demolished'
  | 'forcepaused'

export const DerivativeMarketStatusFilter = {
  active: 'active',
  paused: 'paused',
  expired: 'expired',
  suspended: 'suspended',
  demolished: 'demolished',
  forcepaused: 'forcepaused',
} as const satisfies Record<
  DerivativeMarketStatusFilter,
  DerivativeMarketStatusFilter
>

/** `unspecified` stands for one that this version does not know. */
export type DerivativeMarketStatus =
  | DerivativeMarketStatusFilter
  | 'unspecified'

/** `unspecified` stands for one that this version does not know. */
export type DerivativeOrderState =
  | 'booked'
  | 'filled'
  | 'canceled'
  | 'triggered'
  | 'partialFilled'
  | 'unspecified'

export const DerivativeOrderState = {
  booked: 'booked',
  filled: 'filled',
  canceled: 'canceled',
  /** A stop or take order that placed its order. */
  triggered: 'triggered',
  partialFilled: 'partialFilled',
  unspecified: 'unspecified',
} as const satisfies Record<DerivativeOrderState, DerivativeOrderState>

export type DerivativeOrderType =
  | 'buy'
  | 'sell'
  | 'stopBuy'
  | 'stopSell'
  | 'takeBuy'
  | 'takeSell'
  | 'buyAtomic'
  | 'sellAtomic'
  | 'buyPostOnly'
  | 'sellPostOnly'

export const DerivativeOrderType = {
  buy: 'buy',
  sell: 'sell',
  /** Placed when the mark price rises to the trigger price. */
  stopBuy: 'stopBuy',
  /** Placed when the mark price falls to the trigger price. */
  stopSell: 'stopSell',
  /** Placed when the mark price falls to the trigger price. */
  takeBuy: 'takeBuy',
  /** Placed when the mark price rises to the trigger price. */
  takeSell: 'takeSell',
  /** Executes in the transaction instead of at the end of the block. */
  buyAtomic: 'buyAtomic',
  /** Executes in the transaction instead of at the end of the block. */
  sellAtomic: 'sellAtomic',
  /** Rejected when it would match right away. */
  buyPostOnly: 'buyPostOnly',
  /** Rejected when it would match right away. */
  sellPostOnly: 'sellPostOnly',
} as const satisfies Record<DerivativeOrderType, DerivativeOrderType>

export type DerivativeLimitOrderType = Exclude<
  DerivativeOrderType,
  'buyAtomic' | 'sellAtomic'
>

export type DerivativeMarketOrderType = Exclude<
  DerivativeOrderType,
  'buyPostOnly' | 'sellPostOnly'
>

/** `unspecified` stands for one that this version does not know. */
export type DerivativeListedOrderType = DerivativeOrderType | 'unspecified'

export type DerivativeOrderSide = 'buy' | 'sell'

export const DerivativeOrderSide = {
  buy: 'buy',
  sell: 'sell',
} as const satisfies Record<DerivativeOrderSide, DerivativeOrderSide>

export type DerivativePositionDirection = 'long' | 'short'

export const DerivativePositionDirection = {
  long: 'long',
  short: 'short',
} as const satisfies Record<
  DerivativePositionDirection,
  DerivativePositionDirection
>

export type DerivativeExecutionSide = 'maker' | 'taker'

export const DerivativeExecutionSide = {
  maker: 'maker',
  taker: 'taker',
} as const satisfies Record<DerivativeExecutionSide, DerivativeExecutionSide>

/** All it takes to round an order. A `DerivativeMarket` has it too. */
export type DerivativeMarketTicks = {
  /** Human-readable, in the quote token. */
  readonly minPriceTickSize: string
  /** Human-readable, in contracts. */
  readonly minQuantityTickSize: string
}

export type PerpetualMarketInfo = {
  readonly hourlyFundingRateCap: string
  readonly hourlyInterestRate: string
  /** In Unix milliseconds. */
  readonly nextFundingAt: number
  readonly fundingIntervalSeconds: number
  /** Absent before the first funding. */
  readonly lastFundingRate?: string
  /** Funding paid by one long contract since launch, in the quote token. */
  readonly cumulativeFunding?: string
}

export type ExpiryMarketInfo = {
  /** In Unix milliseconds. */
  readonly expiresAt: number
  /** In the quote token. Absent until the market is settled. */
  readonly settlementPrice?: string
}

/** Amounts, prices and tick sizes are human-readable. */
export type DerivativeMarket = DerivativeMarketTicks & {
  readonly marketId: Hex
  /** E.g. `INJ/USDT PERP`. */
  readonly ticker: string
  readonly marketStatus: DerivativeMarketStatus
  readonly marketType: DerivativeMarketType
  readonly quoteDenom: string
  readonly quoteDecimals: number
  readonly oracleBase: string
  readonly oracleQuote: string
  readonly oracleType: string
  readonly initialMarginRatio: string
  readonly maintenanceMarginRatio: string
  readonly makerFeeRate: string
  readonly takerFeeRate: string
  /** Lowest value of an order, in the quote token. */
  readonly minNotional: string
  readonly perpetualInfo?: PerpetualMarketInfo
  readonly expiryInfo?: ExpiryMarketInfo
}

export type DerivativePriceLevel = {
  /** Human-readable, in the quote token. */
  readonly price: string
  /** Human-readable, in contracts. */
  readonly quantity: string
  /** When the level last changed, in Unix milliseconds. */
  readonly timestamp: number
}

export type DerivativeOrderbook = {
  readonly marketId: Hex
  /** Goes up by one with every change. */
  readonly sequence: bigint
  /** From the highest price to the lowest. */
  readonly buys: readonly DerivativePriceLevel[]
  /** From the lowest price to the highest. */
  readonly sells: readonly DerivativePriceLevel[]
}

/** Prices, quantities and margins are human-readable. */
export type DerivativeOrder = {
  readonly orderHash: string
  readonly marketId: Hex
  readonly subaccountId: Hex
  readonly orderSide: DerivativeOrderSide
  readonly orderType: DerivativeListedOrderType
  readonly price: string
  readonly quantity: string
  readonly unfilledQuantity: string
  /** `0` for reduce-only orders. */
  readonly margin: string
  /** Only of conditional orders. */
  readonly triggerPrice?: string
  readonly isReduceOnly: boolean
  /** Whether it is a stop or a take order. */
  readonly isConditional: boolean
  readonly state: DerivativeOrderState
  readonly feeRecipient: string
  readonly cid?: string
  readonly txHash?: string
  /** The order that this conditional order placed. */
  readonly placedOrderHash?: string
  /** In Unix milliseconds. */
  readonly createdAt: number
  /** In Unix milliseconds. */
  readonly updatedAt: number
}

/** Prices, quantities and margins are human-readable. */
export type DerivativePosition = {
  readonly marketId: Hex
  readonly ticker: string
  readonly subaccountId: Hex
  readonly direction: DerivativePositionDirection
  /** `0` once the position is closed. */
  readonly quantity: string
  readonly entryPrice: string
  readonly markPrice: string
  readonly liquidationPrice: string
  /** Includes the funding that is not settled yet. */
  readonly margin: string
  /** In Unix milliseconds. */
  readonly updatedAt: number
}

/** Prices, quantities and amounts are human-readable. */
export type DerivativeTrade = {
  readonly tradeId: string
  readonly orderHash: string
  readonly marketId: Hex
  readonly subaccountId: Hex
  readonly direction: DerivativeOrderSide
  /** Absent when it does not apply, e.g. when positions were offset. */
  readonly executionSide?: DerivativeExecutionSide
  /** E.g. `market`, `limitFill` or `limitMatchNewOrder`. */
  readonly executionType: string
  readonly price: string
  readonly quantity: string
  readonly margin: string
  /** Negative for a rebate. */
  readonly fee: string
  /** What closing a position returned. */
  readonly payout: string
  /** Realized profit or loss, when known. */
  readonly pnl?: string
  readonly isLiquidation: boolean
  readonly feeRecipient: string
  readonly cid?: string
  /** In Unix milliseconds. */
  readonly executedAt: number
}

export type FundingRate = {
  readonly marketId: Hex
  /** Of one funding interval, e.g. `0.0001`. Longs pay a positive one. */
  readonly rate: string
  /** In Unix milliseconds. */
  readonly timestamp: number
}
