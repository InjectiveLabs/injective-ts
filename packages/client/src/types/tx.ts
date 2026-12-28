import type { SignDocBytes, InjectiveTypedData } from './signer.js'
import type { Coin, TxStatusEvent, RequestOptions } from './common.js'

export type TxFee = {
  readonly amount: readonly Coin[]
  readonly gas: bigint
  readonly payer?: string
  readonly granter?: string
}

/** The signer pays the fee. */
export type DirectFeeMode = {
  readonly type: 'direct'
}

/** An `x/feegrant` allowance pays the fee. */
export type FeeGrantFeeMode = {
  readonly type: 'feeGrant'
  /** When omitted, an allowance is provisioned automatically. */
  readonly granter?: string
  /**
   * Sends with `feeDelegation` instead when no allowance can be provisioned, or
   * when it does not cover the messages. Has no effect with a `granter`.
   * Defaults to `false`, which throws.
   */
  readonly fallbackToDelegation?: boolean
}

/** Injective's fee delegation service co-signs and pays the fee. */
export type FeeDelegationFeeMode = {
  readonly type: 'feeDelegation'
}

export type FeePayerCoSignContext = {
  readonly feePayer: string
  /** What the fee payer signs, with its own account number. */
  readonly signDoc: SignDocBytes
  /** Present when the transaction is signed with EIP-712. */
  readonly typedData?: InjectiveTypedData
}

type FeePayerAccount = {
  readonly type: 'feePayer'
  readonly feePayer: string
  /** Looked up when omitted. Pass it when the chain does not know it yet. */
  readonly feePayerPubKey?: Uint8Array
}

/** The fee payer signs each transaction when asked to. */
export type FeePayerCoSignFeeMode = FeePayerAccount & {
  readonly coSign: (context: FeePayerCoSignContext) => Promise<Uint8Array>
  readonly feePayerSignature?: never
}

/**
 * The fee payer signed one exact transaction in advance, so `gas.limit`,
 * `gas.price` and `timeoutHeight` are required too.
 */
export type FeePayerSignatureFeeMode = FeePayerAccount & {
  readonly feePayerSignature: Uint8Array
  readonly coSign?: never
}

/** An account of yours co-signs and pays the fee. */
export type FeePayerFeeMode = FeePayerCoSignFeeMode | FeePayerSignatureFeeMode

export type FeeMode =
  | DirectFeeMode
  | FeeGrantFeeMode
  | FeeDelegationFeeMode
  | FeePayerFeeMode

/** Every value of a fee mode's `type` tag. */
export const FeeModeType = {
  direct: 'direct',
  feeGrant: 'feeGrant',
  feePayer: 'feePayer',
  feeDelegation: 'feeDelegation',
} as const

export type ConfirmMode = 'included' | 'broadcast'

export const ConfirmMode = {
  included: 'included',
  broadcast: 'broadcast',
} as const satisfies Record<ConfirmMode, ConfirmMode>

export type GasConfig = {
  /** Skips the simulation. */
  readonly limit?: bigint
  /** Fee per unit of gas, in base units of INJ. */
  readonly price?: bigint
  /** Multiplier applied to the simulated gas. */
  readonly adjustment?: number
}

/**
 * Broadcasts are never retried, so there is no `retries`. The reads that prepare
 * one use the default of the client.
 */
export type TxOptions = Omit<RequestOptions, 'retries'> & {
  readonly feeMode?: FeeMode
  /** Defaults to `included`. */
  readonly confirm?: ConfirmMode
  readonly gas?: GasConfig
  readonly memo?: string
  readonly timeoutHeight?: bigint
  readonly onStatus?: (event: TxStatusEvent) => void
}

/** `timeout` applies to each request, and to the wait for inclusion. */
export type ExecuteTxOptions = TxOptions & {
  /** How often to look for the transaction in a block. Defaults to `500`. */
  readonly pollIntervalMs?: number
}

export type SimulateTxOptions = Pick<
  TxOptions,
  'gas' | 'memo' | 'signal' | 'timeout' | 'headers' | 'feeMode'
>

export type WaitForTxOptions = {
  readonly signal?: AbortSignal
  /** For how long to wait in total, in milliseconds. Defaults to a minute. */
  readonly timeout?: number
  /** Defaults to `500`. */
  readonly pollIntervalMs?: number
  readonly headers?: Record<string, string>
}

export type TxEventAttribute = {
  readonly key: string
  readonly value: string
}

export type TxEvent = {
  readonly type: string
  readonly attributes: readonly TxEventAttribute[]
}

export type TxReceipt = {
  readonly txHash: string
  readonly height: bigint
  /** `0` when the transaction succeeded. */
  readonly code: number
  readonly codespace: string
  readonly rawLog: string
  readonly gasUsed: bigint
  readonly gasWanted: bigint
  /** Block time in ISO 8601, when known. */
  readonly timestamp?: string
  readonly events: readonly TxEvent[]
}

/** A transaction that the node accepted, and that is not in a block yet. */
export type BroadcastHandle = {
  readonly txHash: string
  /**
   * Waits until the transaction is in a block. It may still be included after
   * a `TimeoutError`, so wait again instead of sending it again.
   *
   * @example
   * ```ts
   * const { height } = await handle.waitForInclusion({ timeout: 10_000 })
   * ```
   *
   * @throws `WaitForTxError`
   */
  waitForInclusion(options?: WaitForTxOptions): Promise<TxReceipt>
}

export type SimulateResult = {
  readonly gasUsed: bigint
  readonly gasWanted: bigint
}

export type SimulateTxResult = SimulateResult & {
  /** The gas used, with a margin. */
  readonly gasLimit: bigint
  readonly fee: TxFee
}

export type AccountInfo = {
  readonly address: string
  readonly accountNumber: bigint
  readonly sequence: bigint
  /** Absent until the account sends its first transaction. */
  readonly pubKey?: Uint8Array
}
