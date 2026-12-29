import { hexToBytes } from '../encoding/hex.js'
import { assertAccount } from './assertAccount.js'
import { SignerError, requestWallet } from '../errors/index.js'
import {
  injectiveToEth,
  compressPubKey,
  normalizeAddress,
} from '../encoding/address.js'
import type {
  Hex,
  TypedData,
  Eip712Types,
  Eip712Signer,
  Eip712Domain,
  Eip712Version,
  InjectiveAddress,
} from '../types/index.js'

export type ViemAccountLike = {
  readonly address: Hex
  /** `local` for an account that signs by itself, for any chain. */
  readonly type?: string
  readonly publicKey?: Hex
}

export type ViemSignableMessage = string | { readonly raw: Hex | Uint8Array }

export type ViemMessageParameters = {
  readonly message: ViemSignableMessage
}

export type ViemWalletMessageParameters = ViemMessageParameters & {
  /** Can't be typed any closer, like that of `ViemWalletTypedDataParameters`. */
  readonly account: any
}

/**
 * viem types these as hex, but only checks them against `EIP712Domain`, which
 * declares Injective's as strings.
 */
export type ViemTypedDataDomain = Eip712Domain & {
  readonly verifyingContract?: Hex
  readonly salt?: Hex
}

export type ViemTypedDataParameters = {
  readonly types: Eip712Types
  readonly domain: ViemTypedDataDomain
  readonly primaryType: string
  readonly message: Record<string, unknown>
}

export type ViemWalletTypedDataParameters = ViemTypedDataParameters & {
  /**
   * The client's own account, or an address. It can't be typed any closer: viem
   * requires its full `Account` here, which `ViemAccountLike` is only a part of.
   */
  readonly account: any
}

/** A viem `LocalAccount`, such as the result of `privateKeyToAccount`. */
export type ViemLocalAccountLike = ViemAccountLike & {
  signTypedData(parameters: ViemTypedDataParameters): Promise<Hex>
  signMessage?(parameters: ViemMessageParameters): Promise<Hex>
}

export type ViemChainLike = {
  readonly id: number
}

/** A viem `WalletClient`, such as the result of wagmi's `getWalletClient`. */
export type ViemWalletClientLike = {
  readonly account?: ViemAccountLike | Hex
  readonly chain?: ViemChainLike
  getAddresses?(): Promise<readonly Hex[]>
  getChainId?(): Promise<number>
  signTypedData(parameters: ViemWalletTypedDataParameters): Promise<Hex>
  signMessage?(parameters: ViemWalletMessageParameters): Promise<Hex>
}

export type ViemSignerInput = ViemLocalAccountLike | ViemWalletClientLike

export type FromViemOptions = {
  /** Defaults to `v2`. */
  readonly eip712Version?: Eip712Version
  /**
   * The `inj1` or `0x` address of the account to sign with. The signer keeps it
   * when the wallet changes to another one, and then throws an
   * `AccountMismatchError` instead of signing. Defaults to the account of the
   * wallet client, or to the first one of its wallet.
   */
  readonly address?: string
}

type SignerConfig = {
  readonly eip712Version: Eip712Version
  readonly pinnedAddress?: InjectiveAddress
}

const toViemParameters = ({
  types,
  domain,
  message,
  primaryType,
}: TypedData): ViemTypedDataParameters => ({
  types,
  message,
  primaryType,
  domain: domain as ViemTypedDataDomain,
})

const toSignableMessage = (message: string | Uint8Array): ViemSignableMessage =>
  typeof message === 'string' ? message : { raw: message }

// Viem clients always have an `account` key, even when it is `undefined`.
const isWalletClient = (
  input: ViemSignerInput,
): input is ViemWalletClientLike =>
  'account' in input || 'getAddresses' in input

const toAddress = (account: ViemAccountLike | Hex): Hex => {
  const address = typeof account === 'string' ? account : account.address

  if (!address) {
    throw new SignerError('The account has no address')
  }

  return address
}

const assertPinned = <Account extends ViemAccountLike | Hex>(
  account: Account,
  pinnedAddress?: InjectiveAddress,
): Account => {
  if (pinnedAddress) {
    assertAccount(pinnedAddress, toAddress(account))
  }

  return account
}

const resolveAccount = async (
  walletClient: ViemWalletClientLike,
  pinnedAddress?: InjectiveAddress,
): Promise<ViemAccountLike | Hex> => {
  if (walletClient.account) {
    return assertPinned(walletClient.account, pinnedAddress)
  }

  const addresses = (await walletClient.getAddresses?.()) ?? []
  const account =
    addresses.find((address) => normalizeAddress(address) === pinnedAddress) ??
    addresses[0]

  if (!account) {
    throw new SignerError('The wallet client has no account')
  }

  return assertPinned(account, pinnedAddress)
}

const findPublicKey = (account?: ViemAccountLike | Hex): Hex | undefined =>
  typeof account === 'object' ? account.publicKey : undefined

const providePubKey = (
  account: ViemAccountLike | Hex | undefined,
  pinnedAddress?: InjectiveAddress,
): Pick<Eip712Signer, 'getPubKey'> => {
  const publicKey = findPublicKey(account)

  return account && publicKey
    ? {
        getPubKey: () =>
          requestWallet(() => {
            assertPinned(account, pinnedAddress)

            return compressPubKey(hexToBytes(publicKey))
          }),
      }
    : {}
}

const isLocal = (account?: ViemAccountLike | Hex): boolean =>
  typeof account === 'object' && account.type === 'local'

const provideChain = (
  walletClient: ViemWalletClientLike,
): Pick<Eip712Signer, 'getChainId' | 'signsForAnyChain'> => {
  if (isLocal(walletClient.account)) {
    return { signsForAnyChain: true }
  }

  if (!walletClient.getChainId && !walletClient.chain) {
    return {}
  }

  return {
    getChainId: () =>
      requestWallet(async () => {
        const chainId =
          (await walletClient.getChainId?.()) ?? walletClient.chain?.id

        if (chainId === undefined) {
          throw new SignerError('The wallet client has no chain')
        }

        return chainId
      }),
  }
}

const fromWalletClient = (
  walletClient: ViemWalletClientLike,
  { eip712Version, pinnedAddress }: SignerConfig,
): Eip712Signer => ({
  eip712Version,
  type: 'eip712',
  getAddress: () =>
    requestWallet(async () =>
      pinnedAddress
        ? injectiveToEth(pinnedAddress)
        : toAddress(await resolveAccount(walletClient)),
    ),
  signTypedData: (payload) =>
    requestWallet(async () =>
      walletClient.signTypedData({
        ...toViemParameters(payload),
        // Given only the address of a local account, viem would ask the RPC to
        // sign, so pass the account on as is.
        account: await resolveAccount(walletClient, pinnedAddress),
      }),
    ),
  ...(walletClient.signMessage && {
    signMessage: (message) =>
      requestWallet(async () => {
        const account = await resolveAccount(walletClient, pinnedAddress)

        return walletClient.signMessage!({
          account,
          message: toSignableMessage(message),
        })
      }),
  }),
  ...provideChain(walletClient),
  ...providePubKey(walletClient.account, pinnedAddress),
})

const fromLocalAccount = (
  account: ViemLocalAccountLike,
  { eip712Version, pinnedAddress }: SignerConfig,
): Eip712Signer => ({
  eip712Version,
  type: 'eip712',
  signsForAnyChain: true,
  getAddress: () =>
    requestWallet(() =>
      pinnedAddress ? injectiveToEth(pinnedAddress) : toAddress(account),
    ),
  signTypedData: (payload) =>
    requestWallet(() =>
      assertPinned(account, pinnedAddress).signTypedData(
        toViemParameters(payload),
      ),
    ),
  ...(account.signMessage && {
    signMessage: (message) =>
      requestWallet(() =>
        assertPinned(account, pinnedAddress).signMessage!({
          message: toSignableMessage(message),
        }),
      ),
  }),
  ...providePubKey(account, pinnedAddress),
})

/**
 * Creates a signer from a viem `WalletClient` or `LocalAccount`. It follows the
 * account of the wallet client, unless `address` is set.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason.
 *
 * @throws `ValidationError` when the address is invalid.
 * @throws {@link SignerError} when the input is neither of them.
 *
 * @example
 * ```ts
 * const signer = fromViem(walletClient)
 * ```
 *
 * @example
 * ```ts
 * const signer = fromViem(walletClient, { address: '0x...' })
 * ```
 */
export const fromViem = (
  walletClientOrAccount: ViemSignerInput,
  { address, eip712Version = 'v2' }: FromViemOptions = {},
): Eip712Signer => {
  const config: SignerConfig = {
    eip712Version,
    pinnedAddress:
      address === undefined ? undefined : normalizeAddress(address),
  }

  if (isWalletClient(walletClientOrAccount)) {
    return fromWalletClient(walletClientOrAccount, config)
  }

  if ('address' in walletClientOrAccount) {
    return fromLocalAccount(walletClientOrAccount, config)
  }

  throw new SignerError('Expected a viem wallet client or local account')
}
