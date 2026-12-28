import type { Hex } from '../../types/index.js'

export type SpotMarketStatusFilter =
  | 'active'
  | 'paused'
  | 'expired'
  | 'suspended'
  | 'demolished'

export const SpotMarketStatusFilter = {
  active: 'active',
  paused: 'paused',
  expired: 'expired',
  suspended: 'suspended',
  demolished: 'demolished',
} as const satisfies Record<SpotMarketStatusFilter, SpotMarketStatusFilter>

/** `unspecified` stands for one that this version does not know. */
export type SpotMarketStatus = SpotMarketStatusFilter | 'unspecified'

export type SpotSide = 'buy' | 'sell'

export const SpotSide = {
  buy: 'buy',
  sell: 'sell',
} as const satisfies Record<SpotSide, SpotSide>

export type SpotExecutionSide = 'maker' | 'taker'

export const SpotExecutionSide = {
  maker: 'maker',
  taker: 'taker',
} as const satisfies Record<SpotExecutionSide, SpotExecutionSide>

/** `unspecified` stands for one that this version does not know. */
export type SpotOrderState =
  | 'booked'
  | 'filled'
  | 'canceled'
  | 'partialFilled'
  | 'unspecified'

export const SpotOrderState = {
  booked: 'booked',
  filled: 'filled',
  canceled: 'canceled',
  partialFilled: 'partialFilled',
  unspecified: 'unspecified',
} as const satisfies Record<SpotOrderState, SpotOrderState>

/** Post-only orders are canceled instead of matched right away. */
export type SpotLimitOrderType = 'buy' | 'sell' | 'buyPostOnly' | 'sellPostOnly'

export const SpotLimitOrderType = {
  buy: 'buy',
  sell: 'sell',
  buyPostOnly: 'buyPostOnly',
  sellPostOnly: 'sellPostOnly',
} as const satisfies Record<SpotLimitOrderType, SpotLimitOrderType>

/** Atomic orders are executed right away, for a higher fee. */
export type SpotMarketOrderType = 'buy' | 'sell' | 'buyAtomic' | 'sellAtomic'

export const SpotMarketOrderType = {
  buy: 'buy',
  sell: 'sell',
  buyAtomic: 'buyAtomic',
  sellAtomic: 'sellAtomic',
} as const satisfies Record<SpotMarketOrderType, SpotMarketOrderType>

export type SpotOrderType = SpotLimitOrderType | SpotMarketOrderType

export const SpotOrderType = {
  buy: 'buy',
  sell: 'sell',
  buyAtomic: 'buyAtomic',
  sellAtomic: 'sellAtomic',
  buyPostOnly: 'buyPostOnly',
  sellPostOnly: 'sellPostOnly',
} as const satisfies Record<SpotOrderType, SpotOrderType>

/** All it takes to round an order. A `SpotMarket` has it too. */
export type SpotMarketTicks = {
  /** Human-readable, in the quote token, e.g. `0.001`. */
  readonly minPriceTickSize: string
  /** Human-readable, in the base token, e.g. `0.001`. */
  readonly minQuantityTickSize: string
}

export type SpotMarket = SpotMarketTicks & {
  readonly marketId: Hex
  /** E.g. `INJ/USDT`. */
  readonly ticker: string
  readonly marketStatus: SpotMarketStatus
  readonly baseDenom: string
  readonly quoteDenom: string
  readonly baseDecimals: number
  readonly quoteDecimals: number
  /** A fraction, e.g. `0.001` for 0.1%. Negative when makers get a rebate. */
  readonly makerFeeRate: string
  /** A fraction, e.g. `0.001` for 0.1%. */
  readonly takerFeeRate: string
  /** The lowest price times quantity of an order, in the quote token. */
  readonly minNotional: string
}

export type SpotPriceLevel = {
  /** Human-readable, in the quote token. */
  readonly price: string
  /** Human-readable, in the base token. */
  readonly quantity: string
  /** When it last changed, in Unix milliseconds. */
  readonly timestamp: number
}

export type SpotOrderbook = {
  readonly marketId: Hex
  /** Goes up by one with each change of the orderbook. */
  readonly sequence: bigint
  /** The highest price first. */
  readonly buys: readonly SpotPriceLevel[]
  /** The lowest price first. */
  readonly sells: readonly SpotPriceLevel[]
}

export type SpotOrder = {
  readonly orderHash: string
  readonly marketId: Hex
  readonly subaccountId: Hex
  readonly orderSide: SpotSide
  /** Human-readable, in the quote token. */
  readonly price: string
  /** Human-readable, in the base token. */
  readonly quantity: string
  /** Human-readable, in the base token. */
  readonly unfilledQuantity: string
  readonly state: SpotOrderState
  readonly feeRecipient: string
  /** In Unix milliseconds. */
  readonly createdAt: number
  /** In Unix milliseconds. */
  readonly updatedAt: number
  /** The transaction that placed it. Absent when it is not known. */
  readonly txHash?: string
  /** The id that the client gave it. */
  readonly cid?: string
}

export type SpotTrade = {
  readonly tradeId: string
  readonly orderHash: string
  readonly marketId: Hex
  readonly subaccountId: Hex
  readonly direction: SpotSide
  readonly executionSide?: SpotExecutionSide
  /** E.g. `market` or `limitFill`. */
  readonly executionType: string
  /** Human-readable, in the quote token. */
  readonly price: string
  /** Human-readable, in the base token. */
  readonly quantity: string
  /** Human-readable, in the quote token. Negative for a rebate. */
  readonly fee: string
  readonly feeRecipient: string
  /** In Unix milliseconds. */
  readonly executedAt: number
  /** The id that the client gave the order. */
  readonly cid?: string
}
