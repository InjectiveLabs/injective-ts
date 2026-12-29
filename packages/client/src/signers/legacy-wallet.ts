import * as v from 'valibot'
import { base64 } from '@scure/base'
import { utf8ToBytes } from '@noble/hashes/utils'
import { Eip712Version } from '../types/index.js'
import { normalizeSignature } from './signature.js'
import { bytesToHex, hexToBytes } from '../encoding/hex.js'
import { injectiveToEth, normalizeAddress } from '../encoding/address.js'
import {
  SignerError,
  requestWallet,
  validateInput,
  UserRejectedError,
} from '../errors/index.js'
import type { CosmosSignatureLike } from './signature.js'
import type { CosmosDirectSignResponse } from './cosmos.js'
import type {
  Hex,
  StdSignDoc,
  Eip712Signer,
  InjectiveAddress,
  CosmosAminoSigner,
  CosmosDirectSigner,
} from '../types/index.js'

export type { CosmosSignatureLike } from './signature.js'
export type { CosmosDirectSignResponse } from './cosmos.js'

const PUB_KEY_LENGTH = 33

const AMINO_WALLETS: readonly string[] = ['ledger-cosmos']

const DIRECT_WALLETS: readonly string[] = [
  'leap',
  'keplr',
  'ninji',
  'owallet',
  'cosmostation',
  'private-key-cosmos',
]

const EVM_WALLETS: readonly string[] = [
  'magic',
  'rabby',
  'privy',
  'BitGet',
  'ledger',
  'phantom',
  'rainbow',
  'turnkey',
  'metamask',
  'keplr-evm',
  'okx-wallet',
  'private-key',
  'trezor-bip32',
  'trezor-bip44',
  'trust-wallet',
  'ledger-legacy',
  'wallet-connect',
  'cosmostation-eth',
]

// Their `getEthereumChainId` always throws.
const WALLETS_WITHOUT_CHAIN: readonly string[] = ['magic', 'turnkey']

// Their `signArbitrary` always throws.
const WALLETS_WITHOUT_MESSAGES: readonly string[] = ['magic']

// Their `signArbitrary` decodes bytes as UTF-8, which loses what isn't. The
// others pass hex on to `personal_sign`, or bytes to a Cosmos extension.
const WALLETS_WITH_TEXTS_ONLY: readonly string[] = [
  'ledger',
  'cosmostation',
  'trezor-bip32',
  'trezor-bip44',
  'ledger-cosmos',
  'ledger-legacy',
]

// Each `getAddresses` call of theirs returns the next page of the device's
// accounts, so the first address is another one every time.
const PAGED_WALLETS: readonly string[] = [
  'ledger',
  'trezor-bip32',
  'trezor-bip44',
  'ledger-cosmos',
  'ledger-legacy',
]

// The legacy exceptions replace what the wallet said by the first one, and keep
// no cause. The others are all that a Trezor and a Ledger say.
const LEGACY_REJECTION =
  /^(?:the request has been rejected|Cancelled|UserRefusedOnDevice)$/i

export type LegacyTxRaw = {
  bodyBytes: Uint8Array
  authInfoBytes: Uint8Array
  signatures: Uint8Array[]
}

export type LegacyDirectSignRequest = {
  readonly txRaw: LegacyTxRaw
  readonly accountNumber: number
  readonly chainId: string
  readonly address: string
}

export type LegacyAminoSignRequest = {
  readonly signDoc: StdSignDoc
  readonly address: string
}

export type LegacyAminoSignResponse = {
  /** Ledger leaves it out, having signed what was requested. */
  readonly signed?: StdSignDoc
  readonly signature: CosmosSignatureLike
}

/** A `BaseWalletStrategy` or `WalletStrategy` of `@injectivelabs/wallet-*`. */
export type WalletStrategyLike = {
  getWallet(): string
  getAddresses(args?: unknown): Promise<readonly string[]>
  getPubKey(address?: string): Promise<string>
  getEthereumChainId(): Promise<string>
  signEip712TypedData(typedData: string, address: string): Promise<string>
  signCosmosTransaction(
    transaction: LegacyDirectSignRequest,
  ): Promise<CosmosDirectSignResponse>
  signAminoCosmosTransaction(
    transaction: LegacyAminoSignRequest,
  ): Promise<LegacyAminoSignResponse>
  signArbitrary(
    signer: string,
    data: string | Uint8Array,
  ): Promise<string | void>
}

export type LegacyWalletSigner =
  | Eip712Signer
  | CosmosDirectSigner
  | CosmosAminoSigner

export type LegacyWalletSignerType = 'eip712' | 'cosmos-direct' | 'cosmos-amino'

export const LegacyWalletSignerType = {
  eip712: 'eip712',
  cosmosDirect: 'cosmos-direct',
  cosmosAmino: 'cosmos-amino',
} as const satisfies Record<string, LegacyWalletSignerType>

export type FromWalletStrategyOptions = {
  /**
   * Defaults to what the strategy's current wallet supports. Required for a
   * wallet that this package doesn't know.
   */
  readonly type?: LegacyWalletSignerType
  /**
   * The `inj1` or `0x` address of the account to sign with. Defaults to the
   * first address of the wallet. A hardware wallet only signs for one that its
   * strategy has listed before, with `getAddresses`.
   */
  readonly address?: string
  /** Only used by `eip712` signers. Defaults to `v2`. */
  readonly eip712Version?: Eip712Version
  /**
   * The chain that the wallet is connected to. Only used by `eip712` signers.
   * Defaults to what the wallet reports.
   */
  readonly ethereumChainId?: number
}

type WalletSession = {
  readonly wallet: string
  getStrategy(): WalletStrategyLike
  getAddress(): Promise<string>
}

const createOptionsSchema = () =>
  v.object({
    address: v.optional(v.string()),
    type: v.optional(v.picklist(Object.values(LegacyWalletSignerType))),
    eip712Version: v.optional(v.picklist(Object.values(Eip712Version))),
    ethereumChainId: v.optional(
      v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    ),
  })

const resolveSignerType = (wallet: string): LegacyWalletSignerType => {
  if (EVM_WALLETS.includes(wallet)) {
    return 'eip712'
  }

  if (AMINO_WALLETS.includes(wallet)) {
    return 'cosmos-amino'
  }

  if (DIRECT_WALLETS.includes(wallet)) {
    return 'cosmos-direct'
  }

  throw new SignerError(
    `Unknown wallet: ${wallet}. Pass the \`type\` of signer that it supports`,
  )
}

const isLegacyRejection = (error: unknown): boolean =>
  error instanceof Error && LEGACY_REJECTION.test(error.message.trim())

const requestLegacyWallet = <T>(request: () => Promise<T>): Promise<T> =>
  requestWallet(async () => {
    try {
      return await request()
    } catch (error) {
      throw isLegacyRejection(error)
        ? new UserRejectedError('The user rejected the request', {
            cause: error,
          })
        : error
    }
  })

const readWallet = (strategy: WalletStrategyLike): string => {
  try {
    return strategy.getWallet()
  } catch (error) {
    throw new SignerError('The strategy did not return its wallet', {
      cause: error,
    })
  }
}

const createSession = (
  strategy: WalletStrategyLike,
  pinnedAddress?: InjectiveAddress,
): WalletSession => {
  const wallet = readWallet(strategy)
  let pagedAddress: Promise<string> | undefined

  const getStrategy = (): WalletStrategyLike => {
    const currentWallet = readWallet(strategy)

    if (currentWallet !== wallet) {
      throw new SignerError(
        `The strategy was switched from ${wallet} to ${currentWallet}. ` +
          'Create another signer for it',
      )
    }

    return strategy
  }

  const fetchAddress = async (): Promise<string> => {
    // Magic destructures the argument, so it can't be left out.
    const [address] = await getStrategy().getAddresses({})

    if (!address) {
      throw new SignerError('The wallet has no addresses')
    }

    return address
  }

  const fetchPagedAddress = async (): Promise<string> => {
    try {
      return await fetchAddress()
    } catch (error) {
      pagedAddress = undefined

      throw error
    }
  }

  return {
    wallet,
    getStrategy,
    getAddress: async () => {
      getStrategy()

      if (pinnedAddress !== undefined) {
        return pinnedAddress
      }

      if (!PAGED_WALLETS.includes(wallet)) {
        return fetchAddress()
      }

      pagedAddress ??= fetchPagedAddress()

      return pagedAddress
    },
  }
}

const parseChainId = (chainId: string): number => {
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(chainId)) {
    return Number(chainId)
  }

  // The private key strategy returns hex without the prefix.
  if (/^[0-9a-f]+$/i.test(chainId)) {
    return parseInt(chainId, 16)
  }

  throw new SignerError(`The wallet returned an invalid chain id: ${chainId}`)
}

const decodeText = (wallet: string, bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    )
  } catch (error) {
    throw new SignerError(
      `The ${wallet} wallet can only sign texts, and these bytes are not valid UTF-8`,
      { cause: error },
    )
  }
}

const signArbitrary = async (
  session: WalletSession,
  address: string,
  data: string | Uint8Array,
): Promise<string> => {
  const { wallet } = session
  const message =
    typeof data !== 'string' && WALLETS_WITH_TEXTS_ONLY.includes(wallet)
      ? decodeText(wallet, data)
      : data
  const signature = await session.getStrategy().signArbitrary(address, message)

  if (!signature) {
    throw new SignerError(
      `The ${wallet} wallet does not support arbitrary signing`,
    )
  }

  return signature
}

/** Wallets take hex for bytes, so a text in hex has to be the hex of that text. */
const toPersonalMessage = (
  wallet: string,
  message: string | Uint8Array,
): string | Uint8Array => {
  if (WALLETS_WITH_TEXTS_ONLY.includes(wallet)) {
    return message
  }

  if (typeof message !== 'string') {
    return bytesToHex(message)
  }

  return message.startsWith('0x') ? bytesToHex(utf8ToBytes(message)) : message
}

const toEip712Signer = (
  session: WalletSession,
  { ethereumChainId, eip712Version = 'v2' }: FromWalletStrategyOptions,
): Eip712Signer => {
  const getAddress = async (): Promise<Hex> =>
    injectiveToEth(normalizeAddress(await session.getAddress()))

  const signer: Eip712Signer = {
    eip712Version,
    type: 'eip712',
    getAddress: () => requestLegacyWallet(getAddress),
    signTypedData: (payload) =>
      requestLegacyWallet(async () => {
        const address = await getAddress()
        const signature = await session
          .getStrategy()
          .signEip712TypedData(JSON.stringify(payload), address)

        return bytesToHex(hexToBytes(signature))
      }),
    ...(!WALLETS_WITHOUT_MESSAGES.includes(session.wallet) && {
      signMessage: (message) =>
        requestLegacyWallet(async () => {
          const signature = await signArbitrary(
            session,
            await getAddress(),
            toPersonalMessage(session.wallet, message),
          )

          return bytesToHex(hexToBytes(signature))
        }),
    }),
  }

  if (ethereumChainId !== undefined) {
    return { ...signer, getChainId: async () => ethereumChainId }
  }

  if (WALLETS_WITHOUT_CHAIN.includes(session.wallet)) {
    return signer
  }

  return {
    ...signer,
    getChainId: () =>
      requestLegacyWallet(async () =>
        parseChainId(await session.getStrategy().getEthereumChainId()),
      ),
  }
}

const toCosmosAccountMethods = (
  session: WalletSession,
): Required<Pick<CosmosDirectSigner, 'getAccount' | 'signArbitrary'>> => ({
  getAccount: () =>
    requestLegacyWallet(async () => {
      const address = normalizeAddress(await session.getAddress())
      const pubKey = base64.decode(
        await session.getStrategy().getPubKey(address),
      )

      if (pubKey.length !== PUB_KEY_LENGTH) {
        throw new SignerError('The wallet returned an invalid public key')
      }

      return { address, pubKey }
    }),
  signArbitrary: (_chainId, address, data) =>
    requestLegacyWallet(() => signArbitrary(session, address, data)),
})

const toDirectSigner = (session: WalletSession): CosmosDirectSigner => ({
  type: 'cosmos-direct',
  ...toCosmosAccountMethods(session),
  signDirect: (address, { chainId, bodyBytes, accountNumber, authInfoBytes }) =>
    requestLegacyWallet(async () => {
      const { signed, signature } = await session
        .getStrategy()
        .signCosmosTransaction({
          address,
          chainId,
          accountNumber: Number(accountNumber),
          txRaw: { bodyBytes, authInfoBytes, signatures: [] },
        })

      return {
        signed: {
          chainId: signed.chainId,
          bodyBytes: signed.bodyBytes,
          authInfoBytes: signed.authInfoBytes,
          accountNumber: BigInt(signed.accountNumber.toString()),
        },
        signature: normalizeSignature(signature),
      }
    }),
})

const toAminoSigner = (session: WalletSession): CosmosAminoSigner => ({
  type: 'cosmos-amino',
  ...toCosmosAccountMethods(session),
  signAmino: (address, signDoc) =>
    requestLegacyWallet(async () => {
      const { signature, signed = signDoc } = await session
        .getStrategy()
        .signAminoCosmosTransaction({ address, signDoc })

      return { signed, signature: normalizeSignature(signature) }
    }),
})

/**
 * Creates a signer from a wallet strategy of `@injectivelabs/wallet-*`, for the
 * wallet that it is on. Its type is what that wallet supports: `eip712` for EVM
 * wallets, `cosmos-amino` for a Ledger with the Cosmos app, and `cosmos-direct`
 * for the other Cosmos wallets. It uses the first address of the wallet, unless
 * `address` is set.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason, such as the strategy
 * being on another wallet by then: create a new signer after `setWallet`.
 *
 * @throws `ValidationError` when an option is invalid.
 * @throws {@link SignerError} when the strategy has no wallet, or one that isn't
 * known: pass its `type` then.
 *
 * @example
 * ```ts
 * const signer = fromWalletStrategy(walletStrategy)
 * ```
 *
 * @example
 * ```ts
 * const [, second] = await walletStrategy.getAddresses()
 * const signer = fromWalletStrategy(walletStrategy, { address: second })
 * ```
 */
export function fromWalletStrategy(
  strategy: WalletStrategyLike,
  options?: FromWalletStrategyOptions & { readonly type?: undefined },
): LegacyWalletSigner
/**
 * Creates a signer that signs EIP-712 typed data, from a wallet strategy of
 * `@injectivelabs/wallet-*` that is on an EVM wallet.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason, such as the strategy
 * being on another wallet by then: create a new signer after `setWallet`.
 *
 * @throws `ValidationError` when an option is invalid.
 * @throws {@link SignerError} when the strategy has no wallet.
 *
 * @example
 * ```ts
 * const signer = fromWalletStrategy(walletStrategy, {
 *   type: 'eip712',
 *   ethereumChainId: 1,
 * })
 * ```
 */
export function fromWalletStrategy(
  strategy: WalletStrategyLike,
  options: FromWalletStrategyOptions & { readonly type: 'eip712' },
): Eip712Signer
/**
 * Creates a signer that signs the bytes of a transaction, from a wallet strategy
 * of `@injectivelabs/wallet-*` that is on a Cosmos wallet.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason, such as the strategy
 * being on another wallet by then: create a new signer after `setWallet`.
 *
 * @throws `ValidationError` when an option is invalid.
 * @throws {@link SignerError} when the strategy has no wallet.
 *
 * @example
 * ```ts
 * const signer = fromWalletStrategy(walletStrategy, { type: 'cosmos-direct' })
 * ```
 */
export function fromWalletStrategy(
  strategy: WalletStrategyLike,
  options: FromWalletStrategyOptions & { readonly type: 'cosmos-direct' },
): CosmosDirectSigner
/**
 * Creates a signer that signs a transaction as amino JSON, from a wallet strategy
 * of `@injectivelabs/wallet-*` that is on a Cosmos wallet, such as a Ledger.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason, such as the strategy
 * being on another wallet by then: create a new signer after `setWallet`.
 *
 * @throws `ValidationError` when an option is invalid.
 * @throws {@link SignerError} when the strategy has no wallet.
 *
 * @example
 * ```ts
 * const signer = fromWalletStrategy(walletStrategy, { type: 'cosmos-amino' })
 * ```
 */
export function fromWalletStrategy(
  strategy: WalletStrategyLike,
  options: FromWalletStrategyOptions & { readonly type: 'cosmos-amino' },
): CosmosAminoSigner
/**
 * Creates a signer from a wallet strategy of `@injectivelabs/wallet-*`, of the
 * given type or, without one, of the type that its current wallet supports.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason, such as the strategy
 * being on another wallet by then: create a new signer after `setWallet`.
 *
 * @throws `ValidationError` when an option is invalid.
 * @throws {@link SignerError} when the strategy has no wallet, or one that isn't
 * known and there is no `type`.
 *
 * @example
 * ```ts
 * const signer = fromWalletStrategy(walletStrategy, { type })
 * ```
 */
export function fromWalletStrategy(
  strategy: WalletStrategyLike,
  options?: FromWalletStrategyOptions,
): LegacyWalletSigner
export function fromWalletStrategy(
  strategy: WalletStrategyLike,
  options: FromWalletStrategyOptions = {},
): LegacyWalletSigner {
  const { address } = validateInput(createOptionsSchema(), options)
  const session = createSession(
    strategy,
    address === undefined ? undefined : normalizeAddress(address),
  )

  switch (options.type ?? resolveSignerType(session.wallet)) {
    case 'eip712':
      return toEip712Signer(session, options)
    case 'cosmos-amino':
      return toAminoSigner(session)
    case 'cosmos-direct':
      return toDirectSigner(session)
  }
}
