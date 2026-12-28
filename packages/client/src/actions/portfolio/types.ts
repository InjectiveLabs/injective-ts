import type { BankBalance } from '../bank/types.js'
import type { Hex, InjectiveAddress } from '../../types/index.js'

/** In base units. A trading balance can have a fraction of one: `0.065`. */
export type SubaccountDeposit = {
  readonly totalBalance: string
  /** What is not held by open orders and positions. */
  readonly availableBalance: string
}

export type SubaccountBalance = {
  readonly subaccountId: Hex
  readonly denom: string
  readonly deposit: SubaccountDeposit
}

export type PositionDirection = 'long' | 'short'

export const PositionDirection = {
  long: 'long',
  short: 'short',
} as const satisfies Record<PositionDirection, PositionDirection>

/**
 * A derivative position. Its fields named `chain...` are in base units of the
 * quote token of the market, e.g. `105000` for 0.105 USDC. The other ones are
 * human-readable.
 */
export type PortfolioPosition = {
  /** E.g. `INJ/USDC PERP`. */
  readonly ticker: string
  readonly marketId: Hex
  readonly subaccountId: Hex
  readonly direction: PositionDirection
  readonly quantity: string
  /** In USD. */
  readonly markPrice: string
  /**
   * Approximately in USD. Exact when the quote token of the market is a USD
   * stablecoin.
   */
  readonly unrealizedPnl: string
  readonly chainEntryPrice: string
  readonly chainMargin: string
  readonly chainLiquidationPrice: string
  /** In Unix milliseconds. */
  readonly updatedAt: number
}

export type AccountPortfolio = {
  readonly address: InjectiveAddress
  /**
   * In base units. A balance that was spent completely can remain, with an
   * amount of `0`.
   */
  readonly bankBalances: readonly BankBalance[]
  /** A balance that was spent completely can remain, with a deposit of `0`. */
  readonly subaccountBalances: readonly SubaccountBalance[]
  readonly positions: readonly PortfolioPosition[]
}

export type PortfolioUpdateType = 'bank' | 'totalBalance' | 'availableBalance'

export const PortfolioUpdateType = {
  bank: 'bank',
  totalBalance: 'totalBalance',
  availableBalance: 'availableBalance',
} as const satisfies Record<PortfolioUpdateType, PortfolioUpdateType>

/** The new value of a balance. */
export type PortfolioUpdate = {
  /** The bank balance, or which balance of the subaccount. */
  readonly type: PortfolioUpdateType
  readonly denom: string
  /** In base units. The one of a subaccount can have a fraction. */
  readonly amount: string
  /** Absent for the bank balance. */
  readonly subaccountId?: Hex
  /** In Unix milliseconds. */
  readonly timestamp: number
}
