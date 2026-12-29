import { assertAccount } from './assertAccount.js'
import { normalizeSignature } from './signature.js'
import { normalizeAddress } from '../encoding/address.js'
import { SignerError, requestWallet } from '../errors/index.js'
import type { CosmosSignatureLike } from './signature.js'
import type {
  StdSignDoc,
  SignDocBytes,
  SignerAccount,
  InjectiveAddress,
  CosmosAminoSigner,
  CosmosDirectSigner,
} from '../types/index.js'

export type { CosmosSignatureLike } from './signature.js'

export type CosmosAccountData = {
  readonly address: string
  readonly algo: string
  /** Compressed secp256k1 public key (33 bytes). */
  readonly pubkey: Uint8Array
}

/** The sign doc a wallet returns. Some return `accountNumber` as a `Long`. */
export type CosmosSignedDocLike = {
  readonly bodyBytes: Uint8Array
  readonly authInfoBytes: Uint8Array
  readonly chainId: string
  readonly accountNumber: { toString(): string }
}

export type CosmosDirectSignResponse = {
  readonly signed: CosmosSignedDocLike
  readonly signature: CosmosSignatureLike
}

export type CosmosAminoSignResponse = {
  readonly signed: StdSignDoc
  readonly signature: CosmosSignatureLike
}

/**
 * Keplr and Leap have it on the wallet itself, not on its offline signers, so
 * add it to them.
 *
 * @example
 * ```ts
 * const offlineSigner = Object.assign(keplr.getOfflineSigner(chainId), {
 *   signArbitrary: keplr.signArbitrary.bind(keplr),
 * })
 * ```
 */
export type ArbitrarySignerLike = {
  signArbitrary?(
    chainId: string,
    signer: string,
    data: string | Uint8Array,
  ): Promise<{ readonly signature: string }>
}

export type OfflineDirectSignerLike = ArbitrarySignerLike & {
  getAccounts(): Promise<readonly CosmosAccountData[]>
  signDirect(
    signerAddress: string,
    signDoc: SignDocBytes,
  ): Promise<CosmosDirectSignResponse>
}

export type OfflineAminoSignerLike = ArbitrarySignerLike & {
  getAccounts(): Promise<readonly CosmosAccountData[]>
  signAmino(
    signerAddress: string,
    signDoc: StdSignDoc,
  ): Promise<CosmosAminoSignResponse>
}

export type OfflineSignerLike = OfflineDirectSignerLike | OfflineAminoSignerLike

export type OfflineSignerMode = 'direct' | 'amino'

export const OfflineSignerMode = {
  amino: 'amino',
  direct: 'direct',
} as const satisfies Record<OfflineSignerMode, OfflineSignerMode>

export type FromOfflineSignerOptions = {
  /** Defaults to `direct` when the signer supports it, and to `amino` if not. */
  readonly mode?: OfflineSignerMode
  /**
   * The `inj1` or `0x` address of the account to sign with. A wallet without it
   * is an `AccountMismatchError`. Defaults to the wallet's first account.
   */
  readonly address?: string
}

const getAccount = (
  signer: OfflineSignerLike,
  pinnedAddress?: InjectiveAddress,
): Promise<SignerAccount> =>
  requestWallet(async () => {
    const accounts = await signer.getAccounts()
    const account =
      accounts.find(({ address }) => address === pinnedAddress) ?? accounts[0]

    if (!account) {
      throw new SignerError('The wallet has no accounts')
    }

    if (pinnedAddress) {
      assertAccount(pinnedAddress, account.address)
    }

    return { address: account.address, pubKey: account.pubkey }
  })

const forwardSignArbitrary = (
  signer: ArbitrarySignerLike,
): Pick<CosmosDirectSigner, 'signArbitrary'> => {
  const { signArbitrary } = signer

  return signArbitrary
    ? {
        signArbitrary: (chainId, address, data) =>
          requestWallet(async () => {
            const { signature } = await signArbitrary.call(
              signer,
              chainId,
              address,
              data,
            )

            return signature
          }),
      }
    : {}
}

const toDirectSigner = (
  signer: OfflineDirectSignerLike,
  pinnedAddress?: InjectiveAddress,
): CosmosDirectSigner => ({
  type: 'cosmos-direct',
  getAccount: () => getAccount(signer, pinnedAddress),
  ...forwardSignArbitrary(signer),
  signDirect: (address, signDoc) =>
    requestWallet(async () => {
      const { signed, signature } = await signer.signDirect(address, signDoc)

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

const toAminoSigner = (
  signer: OfflineAminoSignerLike,
  pinnedAddress?: InjectiveAddress,
): CosmosAminoSigner => ({
  type: 'cosmos-amino',
  getAccount: () => getAccount(signer, pinnedAddress),
  ...forwardSignArbitrary(signer),
  signAmino: (address, signDoc) =>
    requestWallet(async () => {
      const { signed, signature } = await signer.signAmino(address, signDoc)

      return { signed, signature: normalizeSignature(signature) }
    }),
})

/**
 * Creates a signer from a CosmJS, Keplr or Leap offline signer. It follows the
 * first account of the wallet, unless `address` is set.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason.
 *
 * @throws `ValidationError` when the address is invalid.
 * @throws {@link SignerError} when the signer does not support the mode.
 *
 * @example
 * ```ts
 * const signer = fromOfflineSigner(keplr.getOfflineSigner('injective-1'))
 * ```
 *
 * @example
 * ```ts
 * const signer = fromOfflineSigner(offlineSigner, { address: 'inj1...' })
 * ```
 */
export function fromOfflineSigner(
  signer: OfflineAminoSignerLike,
  options: FromOfflineSignerOptions & { readonly mode: 'amino' },
): CosmosAminoSigner
export function fromOfflineSigner(
  signer: OfflineDirectSignerLike,
  options?: FromOfflineSignerOptions & { readonly mode?: 'direct' },
): CosmosDirectSigner
export function fromOfflineSigner(
  signer: OfflineAminoSignerLike,
  options?: FromOfflineSignerOptions & { readonly mode?: undefined },
): CosmosAminoSigner
export function fromOfflineSigner(
  signer: OfflineSignerLike,
  options?: FromOfflineSignerOptions,
): CosmosDirectSigner | CosmosAminoSigner
export function fromOfflineSigner(
  signer: OfflineSignerLike,
  { mode, address }: FromOfflineSignerOptions = {},
): CosmosDirectSigner | CosmosAminoSigner {
  const pinnedAddress =
    address === undefined ? undefined : normalizeAddress(address)

  if (mode !== 'amino' && 'signDirect' in signer) {
    return toDirectSigner(signer, pinnedAddress)
  }

  if (mode !== 'direct' && 'signAmino' in signer) {
    return toAminoSigner(signer, pinnedAddress)
  }

  throw new SignerError(
    mode
      ? `The offline signer does not support the ${mode} mode`
      : 'Expected an offline signer with signDirect or signAmino',
  )
}
