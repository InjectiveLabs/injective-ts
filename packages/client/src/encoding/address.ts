import { bech32 } from '@scure/base'
import { keccak_256 } from '@noble/hashes/sha3'
import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from './hex.js'
import { ValidationError } from '../errors/index.js'
import type { EvmAddress, InjectiveAddress } from '../types/index.js'

const ADDRESS_LENGTH = 20
const INJECTIVE_PREFIX = 'inj'

const toChecksumAddress = (bytes: Uint8Array): EvmAddress => {
  const address = bytesToHex(bytes).slice(2)
  const hash = bytesToHex(keccak_256(utf8ToBytes(address))).slice(2)
  const checksummed = [...address].map((character, index) =>
    parseInt(hash.charAt(index), 16) >= 8 ? character.toUpperCase() : character,
  )

  return `0x${checksummed.join('')}`
}

const decodeEvmAddress = (address: string): Uint8Array | undefined => {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) {
    return undefined
  }

  const digits = address.slice(2)
  const bytes = hexToBytes(digits)
  const hasChecksum =
    digits !== digits.toLowerCase() && digits !== digits.toUpperCase()

  return hasChecksum && toChecksumAddress(bytes) !== `0x${digits}`
    ? undefined
    : bytes
}

const decodeInjectiveAddress = (address: string): Uint8Array | undefined => {
  const decoded = bech32.decodeUnsafe(address)

  if (decoded?.prefix !== INJECTIVE_PREFIX) {
    return undefined
  }

  const bytes = bech32.fromWordsUnsafe(decoded.words)

  return bytes instanceof Uint8Array && bytes.length === ADDRESS_LENGTH
    ? bytes
    : undefined
}

const encodeInjectiveAddress = (bytes: Uint8Array): InjectiveAddress =>
  bech32.encode(INJECTIVE_PREFIX, bech32.toWords(bytes)) as InjectiveAddress

/** Whether it is a lowercase `inj1` address with a valid checksum. */
export const isInjectiveAddress = (
  address: string,
): address is InjectiveAddress =>
  address.startsWith('inj1') && decodeInjectiveAddress(address) !== undefined

/** Whether it is a `0x` address. In mixed case, the checksum must match. */
export const isEvmAddress = (address: string): address is EvmAddress =>
  decodeEvmAddress(address) !== undefined

/** Converts a `0x` address to its `inj1` form. */
export const ethToInjective = (address: string): InjectiveAddress => {
  const bytes = decodeEvmAddress(address)

  if (!bytes) {
    throw new ValidationError(`Invalid EVM address: ${address}`)
  }

  return encodeInjectiveAddress(bytes)
}

/** Converts an `inj1` address to its checksummed `0x` form. */
export const injectiveToEth = (address: string): EvmAddress => {
  const bytes = decodeInjectiveAddress(address)

  if (!bytes) {
    throw new ValidationError(`Invalid Injective address: ${address}`)
  }

  return toChecksumAddress(bytes)
}

/** Accepts either address form and returns the `inj1` one. */
export const normalizeAddress = (address: string): InjectiveAddress => {
  const bytes = decodeInjectiveAddress(address) ?? decodeEvmAddress(address)

  if (!bytes) {
    throw new ValidationError(`Invalid address: ${address}`)
  }

  return encodeInjectiveAddress(bytes)
}

const parsePubKey = (pubKey: Uint8Array) => {
  try {
    return secp256k1.ProjectivePoint.fromHex(pubKey)
  } catch (error) {
    throw new ValidationError('Invalid secp256k1 public key', { cause: error })
  }
}

const pubKeyToAddressBytes = (pubKey: Uint8Array): Uint8Array =>
  keccak_256(parsePubKey(pubKey).toRawBytes(false).slice(1)).slice(
    -ADDRESS_LENGTH,
  )

export const compressPubKey = (pubKey: Uint8Array): Uint8Array =>
  parsePubKey(pubKey).toRawBytes(true)

/** Accepts a compressed or uncompressed secp256k1 public key. */
export const pubKeyToEthAddress = (pubKey: Uint8Array): EvmAddress =>
  toChecksumAddress(pubKeyToAddressBytes(pubKey))

/** Accepts a compressed or uncompressed secp256k1 public key. */
export const pubKeyToInjectiveAddress = (
  pubKey: Uint8Array,
): InjectiveAddress => encodeInjectiveAddress(pubKeyToAddressBytes(pubKey))
