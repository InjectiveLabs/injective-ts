import { SignerError, requestWallet } from '../errors/index.js'
import type {
  Hex,
  Eip712Types,
  Eip712Signer,
  Eip712Domain,
  Eip712Version,
  InjectiveTypedData,
} from '../types/index.js'

export type ViemAccountLike = {
  readonly address: Hex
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
}

export type ViemSignerInput = ViemLocalAccountLike | ViemWalletClientLike

export type FromViemOptions = {
  /** Defaults to `v2`. */
  readonly eip712Version?: Eip712Version
}

const toViemParameters = ({
  types,
  domain,
  message,
  primaryType,
}: InjectiveTypedData): ViemTypedDataParameters => ({
  types,
  message,
  primaryType,
  domain: domain as ViemTypedDataDomain,
})

// Viem clients always have an `account` key, even when it is `undefined`.
const isWalletClient = (
  input: ViemSignerInput,
): input is ViemWalletClientLike =>
  'account' in input || 'getAddresses' in input

const resolveAccount = async (
  walletClient: ViemWalletClientLike,
): Promise<ViemAccountLike | Hex> => {
  const account =
    walletClient.account ?? (await walletClient.getAddresses?.())?.[0]

  if (!account) {
    throw new SignerError('The wallet client has no account')
  }

  return account
}

const toAddress = (account: ViemAccountLike | Hex): Hex => {
  const address = typeof account === 'string' ? account : account.address

  if (!address) {
    throw new SignerError('The account has no address')
  }

  return address
}

const fromWalletClient = (
  walletClient: ViemWalletClientLike,
  eip712Version: Eip712Version,
): Eip712Signer => {
  const signer: Eip712Signer = {
    eip712Version,
    type: 'eip712',
    getAddress: () =>
      requestWallet(async () => toAddress(await resolveAccount(walletClient))),
    signTypedData: (payload) =>
      requestWallet(async () =>
        walletClient.signTypedData({
          ...toViemParameters(payload),
          // Given only the address of a local account, viem would ask the RPC
          // to sign, so pass the account on as is.
          account: await resolveAccount(walletClient),
        }),
      ),
  }

  if (!walletClient.getChainId && !walletClient.chain) {
    return signer
  }

  return {
    ...signer,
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

const fromLocalAccount = (
  account: ViemLocalAccountLike,
  eip712Version: Eip712Version,
): Eip712Signer => ({
  eip712Version,
  type: 'eip712',
  getAddress: () => requestWallet(() => toAddress(account)),
  signTypedData: (payload) =>
    requestWallet(() => account.signTypedData(toViemParameters(payload))),
})

/**
 * Creates a signer from a viem `WalletClient` or `LocalAccount`.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason.
 *
 * @throws {@link SignerError} when the input is neither of them.
 *
 * @example
 * ```ts
 * const signer = fromViem(walletClient)
 * ```
 */
export const fromViem = (
  walletClientOrAccount: ViemSignerInput,
  { eip712Version = 'v2' }: FromViemOptions = {},
): Eip712Signer => {
  if (isWalletClient(walletClientOrAccount)) {
    return fromWalletClient(walletClientOrAccount, eip712Version)
  }

  if ('address' in walletClientOrAccount) {
    return fromLocalAccount(walletClientOrAccount, eip712Version)
  }

  throw new SignerError('Expected a viem wallet client or local account')
}
