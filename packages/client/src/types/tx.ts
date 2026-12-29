import type { SequenceMismatchError } from '../errors/index.js'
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

/**
 * An `x/feegrant` allowance pays the fee. Not for EIP-712 signers, for which the
 * chain ignores the allowance: use `feeDelegation` with those.
 */
export type FeeGrantFeeMode = {
  readonly type: 'feeGrant'
  /**
   * When omitted, an allowance is provisioned automatically. It only pays for
   * `MsgExec`, which is what an `autosign` session sends, and for
   * `MsgExecuteContractCompat`.
   */
  readonly granter?: string
  /**
   * Sends with `feeDelegation` when the allowance can't pay: instead of throwing
   * a `FeeGrantError`, or with a `granter`, the `ChainError` or
   * `GrpcTransportError` of a chain that rejects its allowance. Once the
   * transaction is signed, only an `autosign` session does so, because a wallet
   * would have to sign again. Needs a network with fee delegation. Defaults to
   * `false`.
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

export type SignWith = 'session' | 'wallet'

export const SignWith = {
  session: 'session',
  wallet: 'wallet',
} as const satisfies Record<SignWith, SignWith>

export type GasConfig = {
  /** Skips the simulation. */
  readonly limit?: bigint
  /** Fee per unit of gas, in base units of INJ. */
  readonly price?: bigint
  /** Multiplier applied to the simulated gas. */
  readonly adjustment?: number
}

/** Until when the transaction can be included: one or the other. */
export type TxTimeout =
  | {
      /**
       * How many blocks after the latest one, counted right before signing.
       * Defaults to `60`.
       */
      readonly timeoutBlocks?: number
      readonly timeoutHeight?: never
    }
  | {
      /** The last block that can include it. `0n` never times out. */
      readonly timeoutHeight?: bigint
      readonly timeoutBlocks?: never
    }

/**
 * Broadcasts are never retried, so there is no `retries`. The reads that prepare
 * one use the default of the client.
 */
export type TxOptions = Omit<RequestOptions, 'retries'> &
  TxTimeout & {
    readonly feeMode?: FeeMode
    /**
     * Who signs on a client with `autosign`. By default the session does when it
     * can, and `onIneligible` decides about the rest. `session` throws an
     * `AutosignError` instead of asking the wallet: `AutosignNotReadyError` when
     * it needs a setup, `AutosignIneligibleError` when it is not allowed to.
     * `wallet` always asks the wallet. Without `autosign`, the wallet signs and
     * `session` is a `ValidationError`.
     */
    readonly signWith?: SignWith
    /** Defaults to `included`. */
    readonly confirm?: ConfirmMode
    readonly gas?: GasConfig
    readonly memo?: string
    readonly onStatus?: (event: TxStatusEvent) => void
  }

/** What the client did on its own to still get a transaction through. */
export type TxRecoveryEvent =
  | {
      /**
       * The node or fee-delegation gateway rejected the sequence. The
       * submission is retried once with the refreshed sequence.
       */
      readonly type: 'sequenceResync'
      /**
       * Whose sequence was wrong. The signer when the node's answer does not
       * tell it apart from the fee payer.
       */
      readonly address: string
      readonly expectedSequence?: bigint
      readonly error: SequenceMismatchError
    }
  | {
      /** The fee grant can't pay, so `fallbackToDelegation` takes over. */
      readonly type: 'feeGrantFallback'
      /** `afterSign` when the node rejected what an `autosign` session signed. */
      readonly stage: 'beforeSign' | 'afterSign'
      /**
       * Whose allowance was tried. Absent when an automatic one failed before
       * anything was signed.
       */
      readonly granter?: string
      readonly error: unknown
    }

export type OnTxRecovery = (event: TxRecoveryEvent) => void

/** `timeout` applies to each request, and to the wait for inclusion. */
export type ExecuteTxOptions = TxOptions & {
  /** How often to look for the transaction in a block. Defaults to `500`. */
  readonly pollIntervalMs?: number
}

/**
 * The options of a write that always resolves with a receipt, once the
 * transaction is in a block. The first choice for the writes of an extension.
 */
export type IncludedTxOptions = ExecuteTxOptions & {
  readonly confirm?: 'included'
}

export type SimulateTxOptions = Pick<
  TxOptions,
  'gas' | 'memo' | 'signal' | 'timeout' | 'headers' | 'feeMode' | 'signWith'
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

type KeyOfUnion<T> = T extends unknown ? keyof T : never

/**
 * Not a mapped type of its own: with `Options extends StrictTxOptions<Options>`,
 * TypeScript calls its key circular, depending on the file it checks first.
 */
type NoOtherKeys<Given, Known> = Partial<
  Readonly<Record<Exclude<KeyOfUnion<Given>, KeyOfUnion<Known>>, never>>
>

type OptionOf<Options, Name extends string> = NonNullable<
  Options[Name & keyof Options]
>

/**
 * The constraint of the options that a write is generic over, for `TxResult`.
 * `extends ExecuteTxOptions` would also accept misspelled options, which are then
 * ignored.
 *
 * Only for an extension's write that also offers `confirm: 'broadcast'`, as
 * precisely typed as the built-in ones. Take `IncludedTxOptions` otherwise. The
 * default is what counts without options, and what types an inline `onStatus`:
 * next to `confirm: 'broadcast'`, annotate the event as `TxStatusEvent`.
 *
 * @example
 * ```ts
 * const burn = <Options extends StrictTxOptions<Options> = IncludedTxOptions>(
 *   request: BurnRequest,
 *   options?: Options,
 * ): Promise<TxResult<Options>> => send(context, encodeBurn(request), options)
 * ```
 */
export type StrictTxOptions<Options> = ExecuteTxOptions &
  NoOtherKeys<Options, ExecuteTxOptions> & {
    readonly gas?: NoOtherKeys<OptionOf<Options, 'gas'>, GasConfig>
    readonly feeMode?: NoOtherKeys<OptionOf<Options, 'feeMode'>, FeeMode>
  }

/**
 * What sending a transaction with these options resolves with: a receipt, or a
 * handle with `confirm: 'broadcast'`. Without known options it is either.
 */
export type TxResult<Options extends ExecuteTxOptions> = Options extends {
  readonly confirm: 'broadcast'
}
  ? BroadcastHandle
  : 'broadcast' extends Options['confirm' & keyof Options]
    ? TxReceipt | BroadcastHandle
    : TxReceipt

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
