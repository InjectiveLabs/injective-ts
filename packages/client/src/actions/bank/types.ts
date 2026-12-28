export type BankBalance = {
  readonly denom: string
  /** In base units, e.g. `1n` of `inj` is 1e-18 INJ. */
  readonly amount: bigint
}

export type DenomUnit = {
  readonly denom: string
  /** One of this unit is `10 ** exponent` base units. */
  readonly exponent: number
  readonly aliases: readonly string[]
}

export type DenomMetadata = {
  /** The denom that amounts on chain are in, e.g. `inj`. */
  readonly base: string
  /** The denom unit to show to users. */
  readonly display: string
  readonly name: string
  readonly symbol: string
  readonly description: string
  /** Absent when the metadata does not tell. */
  readonly decimals?: number
  readonly denomUnits: readonly DenomUnit[]
  readonly uri: string
  /** SHA-256 hash of the document at `uri`. */
  readonly uriHash: string
}
