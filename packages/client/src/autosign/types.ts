import type { KeyVault } from './vault.js'
import type { AutosignDerivation } from './derivation.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type {
  GrantPlan,
  AutosignGrantSpec,
  ResolvedGrantSpec,
} from './grants.js'
import type {
  FeeMode,
  TxReceipt,
  EncodedMsg,
  RequestOptions,
  BroadcastHandle,
  InjectiveAddress,
  ExecuteTxOptions,
} from '../types/index.js'

export type OnIneligible = 'fallback' | 'throw'

export const OnIneligible = {
  fallback: 'fallback',
  throw: 'throw',
} as const satisfies Record<OnIneligible, OnIneligible>

export type AutosignFeeMode = Exclude<FeeMode, { readonly type: 'feePayer' }>

export type AutosignOptions = {
  /** What the session may do: one authorization per message type and grantee. */
  readonly grants: readonly AutosignGrantSpec[]
  /** Part of the key derivation and of the vault key. Defaults to `injective`. */
  readonly product?: string
  /**
   * Part of the key derivation and of the vault key. Defaults to the name of the
   * client's network.
   */
  readonly network?: string
  /** The EIP-712 domain that EVM wallets show. Defaults to `Injective`. */
  readonly domainName?: string
  /**
   * How to get the session key. Defaults to `v1`. A key that is already in the
   * vault is used however it was made.
   */
  readonly derivation?: AutosignDerivation
  /** Defaults to one that forgets the key with the page or the process. */
  readonly vault?: KeyVault
  /** Defaults to 90 days. */
  readonly grantDurationSeconds?: bigint
  /** How long before their end grants are renewed. Defaults to 30 days. */
  readonly renewThresholdSeconds?: bigint
  /**
   * Who pays the fees of what the session signs, unless a call says otherwise.
   * Defaults to that of the client. With `direct`, the session address pays. A
   * `feePayer` is not supported, because it signs for the primary wallet.
   */
  readonly feeMode?: AutosignFeeMode
  /**
   * What to do with a transaction that the session can't send: ask the primary
   * wallet to sign it, or throw. Defaults to `fallback`.
   */
  readonly onIneligible?: OnIneligible
  /** In milliseconds since the epoch. Defaults to `Date.now`. */
  readonly now?: () => number
}

export type AutosignStatus = {
  /** There is a local key, and everything it needs is granted. */
  readonly enabled: boolean
  readonly hasLocalKey: boolean
  /** Absent without a local key. */
  readonly sessionAddress?: InjectiveAddress
  readonly needsSetup: boolean
  readonly needsRenewal: boolean
  /** When the first grant ends. */
  readonly expiresAt?: Date
  /** What to grant, including what ends soon. Empty without a local key. */
  readonly missingGrants: readonly ResolvedGrantSpec[]
  /** Empty without a local key. */
  readonly activeGrants: readonly AuthzGrant[]
}

export type AutosignPlan = GrantPlan & {
  readonly sessionAddress: InjectiveAddress
  /** The messages that grant what is missing. */
  readonly msgs: readonly EncodedMsg[]
}

export type AutosignSession = {
  readonly sessionAddress: InjectiveAddress
}

export type AutosignSetup<Tx = TxReceipt | BroadcastHandle> =
  AutosignSession & {
    /** Absent when everything was granted already. */
    readonly tx?: Tx
  }

export type AutosignPlanRequest = {
  /** The primary wallet: an `inj1` or `0x` address. */
  readonly granter: string
  /** An `inj1` or `0x` address. Defaults to that of the granter's local key. */
  readonly sessionAddress?: string
}

export type AutosignRevokeRequest = {
  /**
   * An `inj1` or `0x` address. Defaults to that of the signer's local key, so
   * pass it when this device no longer has the key.
   */
  readonly sessionAddress?: string
}

export type AutosignReadActions = {
  /**
   * Gets the address of the session key of a primary wallet, if there is one on
   * this device.
   *
   * @example
   * ```ts
   * const sessionAddress = await client.autosign.getSessionAddress('inj1...')
   * ```
   *
   * @throws `GetSessionAddressError`
   */
  getSessionAddress(
    primaryAddress: string,
  ): Promise<InjectiveAddress | undefined>
  /**
   * Deletes the session key of a primary wallet from this device. What it was
   * granted stays on chain until it ends or is revoked.
   *
   * @example
   * ```ts
   * await client.autosign.clearLocalKey('inj1...')
   * ```
   *
   * @throws `ClearLocalKeyError`
   */
  clearLocalKey(primaryAddress: string): Promise<void>
  /**
   * Compares what a primary wallet granted to what the session needs, without
   * sending or storing anything. Without a `sessionAddress`, it needs a session
   * key on this device.
   *
   * @example
   * ```ts
   * const { missing, msgs } = await client.autosign.planGrants({
   *   granter: 'inj1...',
   *   sessionAddress: 'inj1...',
   * })
   * ```
   *
   * @throws `PlanGrantsError`
   */
  planGrants(
    request: AutosignPlanRequest,
    options?: RequestOptions,
  ): Promise<AutosignPlan>
}

export type AutosignWriteActions = {
  /**
   * Gets the address of the session key of the signer, if there is one on this
   * device.
   *
   * @example
   * ```ts
   * const sessionAddress = await client.autosign.getSessionAddress()
   * ```
   *
   * @throws `GetSessionAddressError`
   */
  getSessionAddress(): Promise<InjectiveAddress | undefined>
  /**
   * Deletes the session key of the signer from this device. What it was granted
   * stays on chain until it ends, so call `revoke` first to take it back.
   *
   * @example
   * ```ts
   * await client.autosign.revoke()
   * await client.autosign.clearLocalKey()
   * ```
   *
   * @throws `ClearLocalKeyError`
   */
  clearLocalKey(): Promise<void>
  /**
   * Compares what the signer granted to what the session needs, without sending
   * or storing anything, or asking the wallet to sign. Without a
   * `sessionAddress`, it needs a session key on this device.
   *
   * @example
   * ```ts
   * const { needsSetup, msgs } = await client.autosign.planGrants()
   * ```
   *
   * @throws `PlanGrantsError`
   */
  planGrants(
    request?: Partial<AutosignPlanRequest>,
    options?: RequestOptions,
  ): Promise<AutosignPlan>
  /**
   * Checks the session key on this device and its grants on chain. Never asks
   * the wallet to sign.
   *
   * @example
   * ```ts
   * const { enabled, needsRenewal } = await client.autosign.status()
   * ```
   *
   * @throws `StatusError`
   */
  status(options?: RequestOptions): Promise<AutosignStatus>
  /**
   * Gets the session key by asking the wallet to sign a text, or generates it
   * when it is ephemeral, and stores it on this device. Replaces the stored one.
   *
   * @example
   * ```ts
   * const { sessionAddress } = await client.autosign.deriveKey()
   * ```
   *
   * @throws `DeriveKeyError`
   */
  deriveKey(options?: Pick<RequestOptions, 'signal'>): Promise<AutosignSession>
  /**
   * Grants the session what is missing or ends soon, in one transaction that
   * the primary wallet signs. Resolves with nothing when nothing is missing.
   * Needs a session key on this device.
   *
   * @example
   * ```ts
   * await client.autosign.deriveKey()
   * await client.autosign.grant()
   * ```
   *
   * @throws `GrantError`
   */
  grant(
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt | undefined>
  /** Resolves with a handle once the node accepted the transaction. */
  grant(
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle | undefined>
  /** Resolves with what `options.confirm` asks for. */
  grant(
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined>
  /**
   * Makes the session ready: derives its key, unless this device has one, and
   * grants it what is missing or ends soon. A corrupt key is derived again,
   * unless it was ephemeral. Calls at the same time share one setup, with the
   * fee and gas options of the first.
   *
   * @example
   * ```ts
   * const { sessionAddress } = await client.autosign.setup()
   * ```
   *
   * @throws `SetupError`
   */
  setup(
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<AutosignSetup<TxReceipt>>
  /** Resolves with a handle once the node accepted the transaction. */
  setup(
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<AutosignSetup<BroadcastHandle>>
  /** Resolves with what `options.confirm` asks for. */
  setup(options?: ExecuteTxOptions): Promise<AutosignSetup>
  /**
   * Grants again what ends soon, in one transaction that the primary wallet
   * signs. Resolves with nothing when nothing does. What is not granted at all
   * takes `grant` or `setup`.
   *
   * @example
   * ```ts
   * const { needsRenewal } = await client.autosign.status()
   *
   * if (needsRenewal) {
   *   await client.autosign.renew()
   * }
   * ```
   *
   * @throws `RenewError`
   */
  renew(
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt | undefined>
  /** Resolves with a handle once the node accepted the transaction. */
  renew(
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle | undefined>
  /** Resolves with what `options.confirm` asks for. */
  renew(
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined>
  /**
   * Takes back everything that the session was granted, also what the options no
   * longer ask for, and what they ask for other grantees. It is one transaction
   * that the primary wallet signs. Resolves with nothing when nothing is
   * granted. The key stays on this device until `clearLocalKey`.
   *
   * Grants with an authorization of type `unknown` are left as they are: take
   * those back by message type with `client.authz.revoke`.
   *
   * @example
   * ```ts
   * await client.autosign.revoke()
   * await client.autosign.revoke({ sessionAddress: 'inj1...' })
   * ```
   *
   * @throws `RevokeError`
   */
  revoke(
    request?: AutosignRevokeRequest,
    options?: ExecuteTxOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt | undefined>
  /** Resolves with a handle once the node accepted the transaction. */
  revoke(
    request: AutosignRevokeRequest | undefined,
    options: ExecuteTxOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle | undefined>
  /** Resolves with what `options.confirm` asks for. */
  revoke(
    request?: AutosignRevokeRequest,
    options?: ExecuteTxOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined>
}

export type AutosignReadScope = {
  readonly autosign: AutosignReadActions
}

export type AutosignSigningScope = {
  readonly autosign: AutosignReadActions & AutosignWriteActions
}
