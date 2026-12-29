import type { KeyVault } from './vault.js'
import type { TxMsgs } from '../actions/tx/index.js'
import type { AutosignDerivation } from './derivation.js'
import type { AuthzGrant } from '../actions/authz/index.js'
import type {
  GrantPlan,
  AutosignGrantSpec,
  ResolvedGrantSpec,
} from './grants.js'
import type {
  Hex,
  FeeMode,
  TxReceipt,
  TypedData,
  EvmAddress,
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

/** The primary wallet signs what is about the session itself. */
export type AutosignTxOptions = ExecuteTxOptions & {
  readonly signWith?: 'wallet'
}

export type AutosignMsgsContext = {
  /** The `inj1` address of the primary wallet. */
  readonly granter: InjectiveAddress
  readonly sessionAddress: InjectiveAddress
}

/** Messages, or what makes them once there is a session key. */
export type AutosignMsgs =
  | TxMsgs
  | ((context: AutosignMsgsContext) => TxMsgs | Promise<TxMsgs>)

export type AutosignGrantOptions = AutosignTxOptions & {
  /**
   * What else the primary wallet approves, in the same transaction as the grants
   * and after them. Sent also when no grant is missing.
   */
  readonly msgs?: AutosignMsgs
}

export type AutosignRevokeOptions = AutosignTxOptions & {
  /**
   * What else the primary wallet approves, in the same transaction and after what
   * takes back the grants. Sent also when no grant is left.
   */
  readonly msgs?: AutosignMsgs
}

/**
 * Signs as the session what is not a transaction. Throws an
 * `AutosignNotReadyError` once its key is no longer on this device. Whoever has
 * it can sign anything as the session, but not read the key.
 */
export type SessionSigner = {
  readonly address: InjectiveAddress
  readonly evmAddress: EvmAddress
  /** Compressed secp256k1 public key (33 bytes). */
  readonly pubKey: Uint8Array
  /**
   * Signs a text, or bytes as they are, with EIP-191 (`personal_sign`).
   *
   * @throws `SessionSignError`
   */
  signMessage(message: string | Uint8Array): Promise<Hex>
  /**
   * Signs EIP-712 typed data. Without `types.EIP712Domain`, it is derived from the
   * standard fields of `domain`.
   *
   * @throws `SessionSignError`
   */
  signTypedData(typedData: TypedData): Promise<Hex>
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
    /** Absent when there was nothing to send. */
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
   * Gets the address of the session key of a primary wallet, if there is one on
   * this device. Defaults to that of the signer.
   *
   * @example
   * ```ts
   * const sessionAddress = await client.autosign.getSessionAddress()
   * ```
   *
   * @throws `GetSessionAddressError`
   */
  getSessionAddress(
    primaryAddress?: string,
  ): Promise<InjectiveAddress | undefined>
  /**
   * Deletes the session key of a primary wallet from this device, by default
   * that of the signer. What it was granted stays on chain until it ends, so call
   * `revoke` first to take it back.
   *
   * @example
   * ```ts
   * await client.autosign.revoke()
   * await client.autosign.clearLocalKey()
   * ```
   *
   * @throws `ClearLocalKeyError`
   */
  clearLocalKey(primaryAddress?: string): Promise<void>
  /**
   * Compares what a primary wallet, by default the signer, granted to what the
   * session needs, without sending or storing anything, or asking the wallet to
   * sign. Without a `sessionAddress`, it needs a session key on this device.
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
   * Gets a signer that signs as the session, for a backend that accepts its
   * signatures. It needs a session key on this device, but no grants, and never
   * exposes the private key.
   *
   * @example
   * ```ts
   * const session = await client.autosign.getSessionSigner()
   * const signature = await session.signMessage(`Sign in: ${nonce}`)
   * ```
   *
   * @throws `GetSessionSignerError`
   */
  getSessionSigner(): Promise<SessionSigner>
  /**
   * Fetches ahead of time what the next transaction of the session needs, e.g.
   * when a form opens, so that it only has to be simulated and sent. It lasts
   * for about 10 seconds. Nothing is signed, and calls at the same time share one
   * run. A transaction works as well without it, or after it failed.
   *
   * @example
   * ```ts
   * client.autosign.warmUp().catch(reportError)
   * ```
   *
   * @throws `WarmUpError`
   */
  warmUp(options?: RequestOptions): Promise<void>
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
   * the primary wallet signs, along with `options.msgs`. Resolves with nothing
   * when there is nothing to send. Needs a session key on this device.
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
    options?: AutosignGrantOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt | undefined>
  /** Resolves with a handle once the node accepted the transaction. */
  grant(
    options: AutosignGrantOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle | undefined>
  /** Resolves with what `options.confirm` asks for. */
  grant(
    options?: AutosignGrantOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined>
  /**
   * Makes the session ready: derives its key, unless this device has one, and
   * grants it what is missing or ends soon. A corrupt key is derived again,
   * unless it was ephemeral. Calls at the same time share one setup, with the
   * fee and gas options of the first. One with `msgs` waits for it instead, and
   * then does its own.
   *
   * @example
   * ```ts
   * const { sessionAddress } = await client.autosign.setup()
   * ```
   *
   * @example
   * ```ts
   * await client.autosign.setup({
   *   msgs: ({ granter, sessionAddress }) =>
   *     MsgGrantAllowance.fromJSON({
   *       granter,
   *       grantee: sessionAddress,
   *       allowance: { spendLimit: [] },
   *     }),
   * })
   * ```
   *
   * @throws `SetupError`
   */
  setup(
    options?: AutosignGrantOptions & { readonly confirm?: 'included' },
  ): Promise<AutosignSetup<TxReceipt>>
  /** Resolves with a handle once the node accepted the transaction. */
  setup(
    options: AutosignGrantOptions & { readonly confirm: 'broadcast' },
  ): Promise<AutosignSetup<BroadcastHandle>>
  /** Resolves with what `options.confirm` asks for. */
  setup(options?: AutosignGrantOptions): Promise<AutosignSetup>
  /**
   * Grants again what ends soon, in one transaction that the primary wallet
   * signs, along with `options.msgs`. Resolves with nothing when there is nothing
   * to send. What is not granted at all takes `grant` or `setup`.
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
    options?: AutosignGrantOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt | undefined>
  /** Resolves with a handle once the node accepted the transaction. */
  renew(
    options: AutosignGrantOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle | undefined>
  /** Resolves with what `options.confirm` asks for. */
  renew(
    options?: AutosignGrantOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined>
  /**
   * Takes back everything that the session was granted, also what the options no
   * longer ask for, and what they ask for other grantees. It is one transaction
   * that the primary wallet signs, along with `options.msgs`. Resolves with
   * nothing when there is nothing to send. The key stays on this device until
   * `clearLocalKey`.
   *
   * Only grants are taken back. What else the session may do, such as signing
   * for the wallet, takes `msgs`. Without a session key on this device, pass the
   * `sessionAddress`, also for those.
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
   * @example
   * ```ts
   * await client.autosign.revoke(undefined, {
   *   msgs: ({ granter, sessionAddress }) =>
   *     MsgRevokeAllowance.fromJSON({ granter, grantee: sessionAddress }),
   * })
   * ```
   *
   * @throws `RevokeError`
   */
  revoke(
    request?: AutosignRevokeRequest,
    options?: AutosignRevokeOptions & { readonly confirm?: 'included' },
  ): Promise<TxReceipt | undefined>
  /** Resolves with a handle once the node accepted the transaction. */
  revoke(
    request: AutosignRevokeRequest | undefined,
    options: AutosignRevokeOptions & { readonly confirm: 'broadcast' },
  ): Promise<BroadcastHandle | undefined>
  /** Resolves with what `options.confirm` asks for. */
  revoke(
    request?: AutosignRevokeRequest,
    options?: AutosignRevokeOptions,
  ): Promise<TxReceipt | BroadcastHandle | undefined>
}

export type AutosignReadScope = {
  readonly autosign: AutosignReadActions
}

export type AutosignSigningScope = {
  readonly autosign: AutosignWriteActions
}
