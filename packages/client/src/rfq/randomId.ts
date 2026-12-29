import { bytesToHex } from '../encoding/hex.js'

/** `crypto.randomUUID` only exists in secure contexts, this works in all. */
export const createUuid = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))

  // Version 4, variant 1.
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80

  return bytesToHex(bytes)
    .slice(2)
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
