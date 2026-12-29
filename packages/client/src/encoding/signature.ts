import { secp256k1 } from '@noble/curves/secp256k1'
import { SignerError } from '../errors/index.js'
import { bytesToHex, hexToBytes } from './hex.js'
import type { Hex } from '../types/index.js'

const SIGNATURE_LENGTH = 65
const RECOVERY_OFFSET = 27

/** Wallets return 27 or 28, or 0 or 1 like go-ethereum and some Ledgers. */
export const toRecoveryId = (v: number): 0 | 1 => {
  const recovery = v >= RECOVERY_OFFSET ? v - RECOVERY_OFFSET : v

  if (recovery !== 0 && recovery !== 1) {
    throw new SignerError(`Invalid signature recovery id: ${v}`)
  }

  return recovery
}

const parseSignature = (signature: string) => {
  let bytes: Uint8Array

  try {
    bytes = hexToBytes(signature)
  } catch (error) {
    throw new SignerError('The signature is not valid hex', { cause: error })
  }

  const v = bytes[SIGNATURE_LENGTH - 1]

  if (bytes.length !== SIGNATURE_LENGTH || v === undefined) {
    throw new SignerError(`Expected a ${SIGNATURE_LENGTH}-byte signature`)
  }

  return { rs: bytes.slice(0, -1), recovery: toRecoveryId(v) }
}

export const encodeSignature = (rs: Uint8Array, recovery: number): Hex =>
  bytesToHex(new Uint8Array([...rs, recovery + RECOVERY_OFFSET]))

export const normalizeRecoverableSignature = (signature: string): Hex => {
  const { rs, recovery } = parseSignature(signature)

  return encodeSignature(rs, recovery)
}

/** The compressed key of whoever signed the digest, or some other key. */
export const recoverPubKey = (
  digest: Uint8Array,
  signature: string,
): Uint8Array => {
  const { rs, recovery } = parseSignature(signature)

  try {
    return secp256k1.Signature.fromCompact(rs)
      .addRecoveryBit(recovery)
      .recoverPublicKey(digest)
      .toRawBytes(true)
  } catch (error) {
    throw new SignerError('The signature is invalid', { cause: error })
  }
}

/** Verifies a 64-byte compact secp256k1 signature against a compressed key. */
export const verifyCompactSignature = (
  digest: Uint8Array,
  signature: Uint8Array,
  pubKey: Uint8Array,
): void => {
  let valid = false

  try {
    valid = secp256k1.verify(signature, digest, pubKey, { lowS: false })
  } catch (error) {
    throw new SignerError('The signature is invalid', { cause: error })
  }

  if (!valid) {
    throw new SignerError('The signature does not match the signer account')
  }
}
