import type { AmountCoin } from '../amountCoins.js'

export type FeeAllowanceType = 'basic' | 'periodic' | 'allowedMsg' | 'unknown'

export const FeeAllowanceType = {
  basic: 'basic',
  periodic: 'periodic',
  allowedMsg: 'allowedMsg',
  unknown: 'unknown',
} as const satisfies Record<FeeAllowanceType, FeeAllowanceType>

export type BasicAllowanceLimits = {
  /** What it can spend in total. Unlimited when omitted or empty. */
  readonly spendLimit?: readonly AmountCoin[]
  /** In whole seconds, rounded down. It never expires when omitted. */
  readonly expiration?: Date
}

export type BasicAllowanceInput = BasicAllowanceLimits & {
  readonly type: 'basic'
}

export type PeriodicAllowanceInput = {
  readonly type: 'periodic'
  /** The limits over all the periods. */
  readonly basic?: BasicAllowanceLimits
  readonly periodSeconds: bigint
  /** What it can spend in each period. */
  readonly periodSpendLimit: readonly AmountCoin[]
  /** What is left of this period. Defaults to `periodSpendLimit`. */
  readonly periodCanSpend?: readonly AmountCoin[]
  /** When the next period starts. Defaults to one period from now. */
  readonly periodReset?: Date
}

export type DecodedPeriodicAllowance = {
  readonly type: 'periodic'
  /** The limits over all the periods. */
  readonly basic: BasicAllowanceLimits
  readonly periodSeconds: bigint
  /** What it can spend in each period. */
  readonly periodSpendLimit: readonly AmountCoin[]
  /** What is left of this period. */
  readonly periodCanSpend: readonly AmountCoin[]
  /** When the next period starts. */
  readonly periodReset: Date
}

/** Only pays for transactions in which every message has one of these types. */
export type AllowedMsgAllowanceInput = {
  readonly type: 'allowedMsg'
  readonly allowance: BasicAllowanceInput | PeriodicAllowanceInput
  /** Type URLs, e.g. `/cosmos.bank.v1beta1.MsgSend`. */
  readonly allowedMessages: readonly string[]
}

export type DecodedAllowedMsgAllowance = {
  readonly type: 'allowedMsg'
  readonly allowance: BasicAllowanceInput | DecodedPeriodicAllowance
  /** Type URLs, e.g. `/cosmos.bank.v1beta1.MsgSend`. */
  readonly allowedMessages: readonly string[]
}

/** An allowance that the client can't decode. */
export type UnknownAllowance = {
  readonly type: 'unknown'
  readonly typeUrl: string
  /** The encoded allowance. */
  readonly value: Uint8Array
}

export type FeeAllowanceInput =
  | BasicAllowanceInput
  | PeriodicAllowanceInput
  | AllowedMsgAllowanceInput

export type DecodedFeeAllowance =
  | BasicAllowanceInput
  | DecodedPeriodicAllowance
  | DecodedAllowedMsgAllowance
  | UnknownAllowance

export type FeeGrantRecord = {
  /** The `inj1` address of who pays the fees. */
  readonly granter: string
  /** The `inj1` address of whose fees are paid. */
  readonly grantee: string
  readonly allowance: DecodedFeeAllowance
}
