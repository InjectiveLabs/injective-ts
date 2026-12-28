/** Flattens an intersection so editors show the resulting object. */
export type Prettify<T> = { [Key in keyof T]: T[Key] } & {}

export type Hex = `0x${string}`

export type EvmAddress = Hex

export type InjectiveAddress = `inj1${string}`

/** An amount in base units, e.g. `{ denom: 'inj', amount: '1' }` is 1e-18 INJ. */
export type Coin = {
  readonly denom: string
  readonly amount: string
}

export type AminoMsg = {
  readonly type: string
  readonly value: Record<string, unknown>
}

/** An encoded message, ready to be batched, simulated or sent. */
export type EncodedMsg = {
  /** With the leading slash, e.g. `/cosmos.bank.v1beta1.MsgSend`. */
  readonly typeUrl: string
  readonly value: Uint8Array
  /** Required to sign with Amino or EIP-712 V1. */
  readonly toAmino?: () => AminoMsg
  /** Required to sign with EIP-712 V2. */
  readonly toProtoJson?: () => Record<string, unknown>
  /**
   * Why the chain could not verify an EIP-712 V1 signature of the message, e.g.
   * `it has a decimal field`. Signing it with V1 throws a `ValidationError`.
   */
  readonly eip712V1UnsupportedReason?: string
  /**
   * EIP-712 V1 types of fields whose JSON shape does not tell their chain type
   * (for example 64-bit integers encoded as strings).
   */
  readonly eip712V1FieldTypes?: Readonly<Record<string, string>>
}

export type RequestOptions = {
  readonly signal?: AbortSignal
  /** Deadline of each attempt, in milliseconds. */
  readonly timeout?: number
  /**
   * Extra attempts after a transient failure. Reads only. Defaults to what the
   * client was created with, or `2`.
   */
  readonly retries?: number
  readonly headers?: Record<string, string>
}

export type TxStage = 'signing' | 'broadcast' | 'included'

export const TxStage = {
  signing: 'signing',
  broadcast: 'broadcast',
  included: 'included',
} as const satisfies Record<TxStage, TxStage>

export type TxStatusEvent = {
  readonly stage: TxStage
  readonly txHash?: string
}
