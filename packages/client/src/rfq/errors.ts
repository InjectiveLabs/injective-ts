import {
  ChainError,
  SignerError,
  AutosignError,
  FeeGrantError,
  ValidationError,
  InjectiveClientError,
} from '../errors/index.js'
import type { RfqSetupItem } from './setupTypes.js'
import type { InjectiveClientErrorOptions } from '../errors/index.js'

export type TpSlSide = 'takeProfit' | 'stopLoss'

export type PlacedTpSl = {
  readonly rfqId: bigint
  readonly expiresAt: Date
}

export type PlacedTpSlSides = {
  readonly takeProfit?: PlacedTpSl
  readonly stopLoss?: PlacedTpSl
}

export type RfqSetupRequiredErrorOptions = InjectiveClientErrorOptions & {
  readonly missing: readonly RfqSetupItem[]
}

export type TpSlIncompleteErrorOptions = InjectiveClientErrorOptions & {
  readonly placed: PlacedTpSlSides
  readonly missing: readonly TpSlSide[]
  readonly uncertain: readonly TpSlSide[]
}

export type SettlementUncertainErrorOptions = InjectiveClientErrorOptions & {
  readonly clientId: string
}

type RfqErrorName =
  | 'RfqError'
  | 'NoQuotesError'
  | 'RfqRefusedError'
  | 'QuotesExpiredError'
  | 'TpSlIncompleteError'
  | 'RfqSetupRequiredError'
  | 'SettlementUncertainError'

export class RfqError extends InjectiveClientError {
  override readonly name: RfqErrorName = 'RfqError'
}

/** No market maker made an offer that the order can take. */
export class NoQuotesError extends RfqError {
  override readonly name = 'NoQuotesError' as const
}

/** The quotes, or the request for them, expired before they were used. */
export class QuotesExpiredError extends RfqError {
  override readonly name = 'QuotesExpiredError' as const
}

/** The server did not take the request. Nothing was executed. */
export class RfqRefusedError extends RfqError {
  override readonly name = 'RfqRefusedError' as const
}

/** The account has to grant what is `missing` first, see `prepareSetup`. */
export class RfqSetupRequiredError extends RfqError {
  override readonly name = 'RfqSetupRequiredError' as const
  readonly missing: readonly RfqSetupItem[]

  constructor(message: string, options: RfqSetupRequiredErrorOptions) {
    super(message, options)

    this.missing = options.missing
  }
}

/**
 * Not every side of the take-profit and stop-loss is in place, while the former
 * pair may be cancelled. The position lacks the protection of what is `missing`.
 * Whether the server has what is `uncertain` is unknown: list the orders. Each
 * side that was asked for is in one of the three.
 */
export class TpSlIncompleteError extends RfqError {
  override readonly name = 'TpSlIncompleteError' as const
  readonly placed: PlacedTpSlSides
  readonly missing: readonly TpSlSide[]
  readonly uncertain: readonly TpSlSide[]

  constructor(message: string, options: TpSlIncompleteErrorOptions) {
    super(message, options)

    this.placed = options.placed
    this.missing = options.missing
    this.uncertain = options.uncertain
  }
}

/**
 * The signed request may have been executed, or not. Look it up by its
 * `clientId` before trading again.
 */
export class SettlementUncertainError extends RfqError {
  override readonly name = 'SettlementUncertainError' as const
  readonly clientId: string

  constructor(message: string, options: SettlementUncertainErrorOptions) {
    super(message, options)

    this.clientId = options.clientId
  }
}

const NOT_EXECUTED = [
  SignerError,
  AutosignError,
  ValidationError,
  RfqSetupRequiredError,
  ChainError,
  FeeGrantError,
  NoQuotesError,
  RfqRefusedError,
  QuotesExpiredError,
] as const

/**
 * Whether a trade that failed with this error certainly did not happen, so that
 * another way of trading can't lead to a second one. `false` for every error
 * that leaves a doubt, or that it doesn't know.
 *
 * Only for errors of `trade`, of its handle and of `experimental_tradeSigned`.
 * Those of another call, such as looking up a settlement, are not about whether
 * the trade happened.
 *
 * @example
 * ```ts
 * try {
 *   await client.rfq.experimental_tradeSigned(order)
 * } catch (error) {
 *   if (!isDefinitelyNotExecuted(error)) {
 *     throw error
 *   }
 *
 *   await client.derivatives.placeMarketOrder(fallback)
 * }
 * ```
 */
export const isDefinitelyNotExecuted = (error: unknown): boolean =>
  NOT_EXECUTED.some((errorClass) => error instanceof errorClass)
