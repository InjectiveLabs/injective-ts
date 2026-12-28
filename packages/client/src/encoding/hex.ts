import {
  bytesToHex as nobleBytesToHex,
  hexToBytes as nobleHexToBytes,
} from '@noble/hashes/utils'
import { ValidationError } from '../errors/index.js'
import type { Hex } from '../types/index.js'

/** Encodes bytes as lowercase, 0x-prefixed hex. */
export const bytesToHex = (bytes: Uint8Array): Hex =>
  `0x${nobleBytesToHex(bytes)}`

/** Decodes hex, with or without the 0x prefix. */
export const hexToBytes = (hex: string): Uint8Array => {
  try {
    return nobleHexToBytes(hex.replace(/^0x/i, ''))
  } catch (error) {
    throw new ValidationError('Invalid hex string', { cause: error })
  }
}
