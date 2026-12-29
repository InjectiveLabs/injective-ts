import { keccak_256 } from '@noble/hashes/sha3'
import { concatBytes, utf8ToBytes } from '@noble/hashes/utils'

export const hashMessage = (message: string | Uint8Array): Uint8Array => {
  const bytes = typeof message === 'string' ? utf8ToBytes(message) : message

  return keccak_256(
    concatBytes(
      utf8ToBytes(`\x19Ethereum Signed Message:\n${bytes.length}`),
      bytes,
    ),
  )
}
