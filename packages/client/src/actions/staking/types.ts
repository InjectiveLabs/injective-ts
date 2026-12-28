export type BondStatus = 'unspecified' | 'unbonded' | 'unbonding' | 'bonded'

export const BondStatus = {
  unspecified: 'unspecified',
  unbonded: 'unbonded',
  unbonding: 'unbonding',
  bonded: 'bonded',
} as const satisfies Record<BondStatus, BondStatus>

export type ValidatorDescription = {
  readonly moniker: string
  readonly identity: string
  readonly website: string
  readonly securityContact: string
  readonly details: string
}

/** Fractions as decimals, e.g. `'0.05'` for 5%. */
export type ValidatorCommission = {
  readonly rate: string
  readonly maxRate: string
  /** How much the rate can go up in a day. */
  readonly maxChangeRate: string
  readonly updateTime?: Date
}

export type ValidatorInfo = {
  /** The `injvaloper1` address. */
  readonly address: string
  readonly status: BondStatus
  /** Whether it is excluded from the active set until it unjails itself. */
  readonly jailed: boolean
  /** Everything staked with it, in base units of `inj`. */
  readonly tokens: bigint
  /** A decimal. `tokens / delegatorShares` is what one share is worth. */
  readonly delegatorShares: string
  readonly description: ValidatorDescription
  readonly commission: ValidatorCommission
  /** In base units of `inj`. */
  readonly minSelfDelegation: bigint
  /** The height it last began to unbond at, or zero. */
  readonly unbondingHeight: bigint
  /** When it is done unbonding. Only meaningful while it is `unbonding`. */
  readonly unbondingTime?: Date
}

export type DelegationInfo = {
  /** The `inj1` address. */
  readonly delegator: string
  /** The `injvaloper1` address. */
  readonly validator: string
  /** A decimal: the part of the validator's `delegatorShares`. */
  readonly shares: string
  /** What the shares are worth, in base units of `inj`. */
  readonly balance: bigint
}

export type UnbondingEntry = {
  /** Identifies the entry, e.g. to cancel it. */
  readonly creationHeight: bigint
  /** When the tokens are back in the bank balance. */
  readonly completionTime?: Date
  /** In base units of `inj`. */
  readonly initialBalance: bigint
  /** What is left after slashing and cancelling, in base units of `inj`. */
  readonly balance: bigint
}

export type UnbondingDelegationInfo = {
  /** The `inj1` address. */
  readonly delegator: string
  /** The `injvaloper1` address. */
  readonly validator: string
  readonly entries: readonly UnbondingEntry[]
}

export type RedelegationEntry = {
  readonly creationHeight: bigint
  /** When the tokens can be redelegated again. */
  readonly completionTime?: Date
  /** In base units of `inj`. */
  readonly initialBalance: bigint
  /** In base units of `inj`. */
  readonly balance: bigint
  /** A decimal: the shares received from the destination validator. */
  readonly dstShares: string
}

export type RedelegationInfo = {
  /** The `inj1` address. */
  readonly delegator: string
  /** The `injvaloper1` address that the tokens left. */
  readonly srcValidator: string
  /** The `injvaloper1` address that the tokens went to. */
  readonly dstValidator: string
  readonly entries: readonly RedelegationEntry[]
}

export type DecCoinAmount = {
  readonly denom: string
  /**
   * In base units, with the fraction that is not paid out yet, e.g.
   * `'123456.789'` of `inj` is just above 123456e-18 INJ.
   */
  readonly baseAmount: string
}

export type ValidatorRewards = {
  /** The `injvaloper1` address. */
  readonly validator: string
  readonly rewards: readonly DecCoinAmount[]
}

export type RewardsInfo = {
  readonly total: readonly DecCoinAmount[]
  readonly byValidator: readonly ValidatorRewards[]
}
