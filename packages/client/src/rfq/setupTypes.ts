import type { GrantReason } from '../autosign/index.js'
import type { InjectiveAddress } from '../types/index.js'

export type RfqFeature =
  | 'trade'
  | 'orderbookFallback'
  | 'otherSubaccounts'
  | 'tpSl'
  | 'signedTrade'
  | 'streamAuth'

export const RfqFeature = {
  /** Accepting quotes. */
  trade: 'trade',
  /** `unfilledAction`. */
  orderbookFallback: 'orderbookFallback',
  /** Trading with other subaccounts than the default one. */
  otherSubaccounts: 'otherSubaccounts',
  /** Take-profit and stop-loss orders. */
  tpSl: 'tpSl',
  /** `experimental_tradeSigned`. */
  signedTrade: 'signedTrade',
  /**
   * Lets the session prove whose stream it is, for `openQuoteStream` and
   * `subscribeTpSl`. Needs nothing without a session.
   */
  streamAuth: 'streamAuth',
} as const satisfies Record<RfqFeature, RfqFeature>

/** Lets the contract move funds and positions of the trader. */
export type RfqGrantItem = {
  readonly type: 'grant'
  readonly msgTypeUrl: string
  /** The contract. */
  readonly grantee: InjectiveAddress
  readonly reason: GrantReason
}

/** Lets the session sign for the trader. */
export type RfqDelegationItem = {
  readonly type: 'delegation'
  readonly feature: 'tpSl' | 'signedTrade' | 'streamAuth'
  /** The address of the session. */
  readonly delegate: InjectiveAddress
  readonly reason: GrantReason
}

export type RfqSetupItem = RfqGrantItem | RfqDelegationItem
