import { base64 } from '@scure/base'
import { SignerError, requestWallet } from '../errors/index.js'
import type {
  StdSignDoc,
  SignDocBytes,
  SignerAccount,
  CosmosAminoSigner,
  CosmosDirectSigner,
} from '../types/index.js'

export type CosmosAccountData = {
  readonly address: string
  readonly algo: string
  /** Compressed secp256k1 public key (33 bytes). */
  readonly pubkey: Uint8Array
}

/** The signature itself, in base64 or bytes, or CosmJS's `StdSignature`. */
export type CosmosSignatureLike =
  | string
  | Uint8Array
  | { readonly signature: string | Uint8Array }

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
}

const normalizeSignature = (signature: CosmosSignatureLike): Uint8Array => {
  if (typeof signature === 'string') {
    return base64.decode(signature)
  }

  return 'signature' in signature
    ? normalizeSignature(signature.signature)
    : signature
}

const getAccount = (signer: OfflineSignerLike): Promise<SignerAccount> =>
  requestWallet(async () => {
    const [account] = await signer.getAccounts()

    if (!account) {
      throw new SignerError('The wallet has no accounts')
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
): CosmosDirectSigner => ({
  type: 'cosmos-direct',
  getAccount: () => getAccount(signer),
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

const toAminoSigner = (signer: OfflineAminoSignerLike): CosmosAminoSigner => ({
  type: 'cosmos-amino',
  getAccount: () => getAccount(signer),
  ...forwardSignArbitrary(signer),
  signAmino: (address, signDoc) =>
    requestWallet(async () => {
      const { signed, signature } = await signer.signAmino(address, signDoc)

      return { signed, signature: normalizeSignature(signature) }
    }),
})

/**
 * Creates a signer from a CosmJS, Keplr or Leap offline signer.
 *
 * Its methods throw a `UserRejectedError` when the user declines the request,
 * and a `SignerError` when it fails for any other reason.
 *
 * @throws {@link SignerError} when the signer does not support the mode.
 *
 * @example
 * ```ts
 * const signer = fromOfflineSigner(keplr.getOfflineSigner('injective-1'))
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
  { mode }: FromOfflineSignerOptions = {},
): CosmosDirectSigner | CosmosAminoSigner {
  if (mode !== 'amino' && 'signDirect' in signer) {
    return toDirectSigner(signer)
  }

  if (mode !== 'direct' && 'signAmino' in signer) {
    return toAminoSigner(signer)
  }

  throw new SignerError(
    mode
      ? `The offline signer does not support the ${mode} mode`
      : 'Expected an offline signer with signDirect or signAmino',
  )
}
