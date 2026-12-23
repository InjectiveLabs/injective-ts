// Internal (not re-exported by utils/index.ts): input errors that never carry the private key. The
// hex decoder's and noble's own messages print the value they reject.
import { hexToUint8Array } from './encoding.js'

export const invalidArgument = (message: string, argument: string) =>
  Object.assign(new TypeError(message), {
    code: 'INVALID_ARGUMENT',
    argument,
    value: '[REDACTED]',
  })

export const invalidPrivateKey = () =>
  invalidArgument('invalid private key', 'privateKey')

export const decodePrivateKeyHex = (key: string): Uint8Array => {
  try {
    return hexToUint8Array(key.startsWith('0x') ? key.slice(2) : key)
  } catch {
    throw invalidPrivateKey()
  }
}
