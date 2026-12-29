import { base64 } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2'
import { keccak_256 } from '@noble/hashes/sha3'
import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { serializeStdSignDoc } from './amino.js'

const COMPACT_LENGTH = 64

type Adr36Message = {
  readonly address: string
  readonly message: string | Uint8Array
}

const serializeAdr36 = ({ address, message }: Adr36Message): Uint8Array =>
  serializeStdSignDoc({
    memo: '',
    chain_id: '',
    sequence: '0',
    account_number: '0',
    fee: { gas: '0', amount: [] },
    msgs: [
      {
        type: 'sign/MsgSignData',
        value: {
          signer: address,
          data: base64.encode(
            typeof message === 'string' ? utf8ToBytes(message) : message,
          ),
        },
      },
    ],
  })

/**
 * Wallets hash the document with keccak256, as Injective does, or with SHA-256,
 * as other Cosmos chains do. Takes the signature in base64, and says no to one
 * that is malformed.
 */
export const isAdr36Signature = (
  signature: string,
  pubKey: Uint8Array,
  message: Adr36Message,
): boolean => {
  const document = serializeAdr36(message)

  try {
    const compact = base64.decode(signature).slice(0, COMPACT_LENGTH)

    return [keccak_256, sha256].some((hash) =>
      secp256k1.verify(compact, hash(document), pubKey),
    )
  } catch {
    return false
  }
}
