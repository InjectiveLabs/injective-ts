import { secp256k1 } from '@noble/curves/secp256k1'
import { hexToBytes } from '../encoding/hex.js'
import { SignerError } from '../errors/index.js'
import { hashMessage } from '../encoding/eip191.js'
import { hashTypedData } from '../encoding/eip712.js'
import { encodeSignature } from '../encoding/signature.js'
import { buildSignDoc, computeDirectSignDigest } from '../encoding/tx.js'
import {
  pubKeyToEthAddress,
  pubKeyToInjectiveAddress,
} from '../encoding/address.js'
import type {
  Hex,
  DigestSigner,
  Eip712Signer,
  Eip712Version,
  SignerAccount,
  CosmosDirectSigner,
} from '../types/index.js'

const KEY_LENGTH = 32
const DIGEST_LENGTH = 32

export type PrivateKeyMode = 'cosmos-direct' | 'eip712' | 'digest'

export const PrivateKeyMode = {
  digest: 'digest',
  eip712: 'eip712',
  cosmosDirect: 'cosmos-direct',
} as const

export type FromPrivateKeyOptions = {
  /** Defaults to `cosmos-direct`. */
  readonly mode?: PrivateKeyMode
  /** Only used by the `eip712` mode. Defaults to `v2`. */
  readonly eip712Version?: Eip712Version
}

// Never attach a cause here: it could quote part of the key.
const parsePrivateKey = (privateKey: Uint8Array | string): Uint8Array => {
  let key: Uint8Array

  try {
    key =
      typeof privateKey === 'string'
        ? hexToBytes(privateKey)
        : Uint8Array.from(privateKey)
  } catch {
    throw new SignerError('The private key is not valid hex')
  }

  if (key.length !== KEY_LENGTH) {
    throw new SignerError(`The private key must be ${KEY_LENGTH} bytes long`)
  }

  if (!secp256k1.utils.isValidPrivateKey(key)) {
    throw new SignerError('The private key is not a valid secp256k1 scalar')
  }

  return key
}

const signCompact = (digest: Uint8Array, key: Uint8Array): Uint8Array =>
  secp256k1.sign(digest, key, { lowS: true }).toCompactRawBytes()

const signRecoverable = (digest: Uint8Array, key: Uint8Array): Hex => {
  const signature = secp256k1.sign(digest, key, { lowS: true })

  return encodeSignature(signature.toCompactRawBytes(), signature.recovery)
}

const toDirectSigner = (
  key: Uint8Array,
  account: SignerAccount,
): CosmosDirectSigner => ({
  type: 'cosmos-direct',
  getAccount: async () => account,
  signDirect: async (address, signDoc) => {
    if (address !== account.address) {
      throw new SignerError(`The private key does not belong to ${address}`)
    }

    const digest = computeDirectSignDigest(buildSignDoc(signDoc))

    return { signed: signDoc, signature: signCompact(digest, key) }
  },
})

const toEip712Signer = (
  key: Uint8Array,
  pubKey: Uint8Array,
  eip712Version: Eip712Version,
): Eip712Signer => {
  const address = pubKeyToEthAddress(pubKey)

  return {
    eip712Version,
    type: 'eip712',
    getPubKey: async () => pubKey,
    getAddress: async () => address,
    signMessage: async (message) => signRecoverable(hashMessage(message), key),
    signTypedData: async (payload) =>
      signRecoverable(hashTypedData(payload), key),
  }
}

const toDigestSigner = (
  key: Uint8Array,
  account: SignerAccount,
): DigestSigner => ({
  type: 'digest',
  getAccount: async () => account,
  signDigest: async (digest) => {
    if (digest.length !== DIGEST_LENGTH) {
      throw new SignerError(`The digest must be ${DIGEST_LENGTH} bytes long`)
    }

    return signCompact(digest, key)
  },
})

/**
 * Creates a signer from a secp256k1 private key, given as bytes or as hex with
 * or without the 0x prefix.
 *
 * @throws {@link SignerError} when the private key is invalid.
 *
 * @example
 * ```ts
 * const signer = fromPrivateKey(privateKey)
 * const evmSigner = fromPrivateKey(privateKey, { mode: 'eip712' })
 * ```
 */
export function fromPrivateKey(
  privateKey: Uint8Array | Hex | string,
  options: FromPrivateKeyOptions & { readonly mode: 'eip712' },
): Eip712Signer
export function fromPrivateKey(
  privateKey: Uint8Array | Hex | string,
  options: FromPrivateKeyOptions & { readonly mode: 'digest' },
): DigestSigner
export function fromPrivateKey(
  privateKey: Uint8Array | Hex | string,
  options?: FromPrivateKeyOptions & { readonly mode?: 'cosmos-direct' },
): CosmosDirectSigner
export function fromPrivateKey(
  privateKey: Uint8Array | Hex | string,
  options?: FromPrivateKeyOptions,
): CosmosDirectSigner | Eip712Signer | DigestSigner
export function fromPrivateKey(
  privateKey: Uint8Array | Hex | string,
  { mode = 'cosmos-direct', eip712Version = 'v2' }: FromPrivateKeyOptions = {},
): CosmosDirectSigner | Eip712Signer | DigestSigner {
  const key = parsePrivateKey(privateKey)
  const pubKey = secp256k1.getPublicKey(key, true)

  if (mode === 'eip712') {
    return toEip712Signer(key, pubKey, eip712Version)
  }

  const account = { pubKey, address: pubKeyToInjectiveAddress(pubKey) }

  return mode === 'digest'
    ? toDigestSigner(key, account)
    : toDirectSigner(key, account)
}
