import { hexToBytes } from '../encoding/hex.js'
import { SignerError } from '../errors/index.js'
import { assertAccount } from '../signers/assertAccount.js'
import { pubKeyToEthAddress } from '../encoding/address.js'
import { recoverPubKey, encodeSignature } from '../encoding/signature.js'
import type { Hex } from '../types/index.js'

const SIGNATURE_LENGTH = 65

export type SignatureParts = {
  readonly r: string
  readonly s: string
  readonly v: string | number
}

/**
 * Devices return 0 or 1, 27 or 28, or the value of EIP-155, of which Ledger only
 * has the lowest byte. All but the first two are odd for a recovery id of 0.
 */
const toRecoveryId = (v: bigint): number => Number(v <= 1n ? v : 1n - (v % 2n))

const toWord = (hex: string): string =>
  hex.replace(/^0x/i, '').padStart(64, '0')

export const joinSignature = ({ r, s, v }: SignatureParts): Hex =>
  encodeSignature(
    hexToBytes(`${toWord(r)}${toWord(s)}`),
    toRecoveryId(BigInt(v)),
  )

export const checkSignature = (
  address: Hex,
  digest: Hex,
  signature: string,
): Hex => {
  const bytes = hexToBytes(signature)

  if (bytes.length !== SIGNATURE_LENGTH) {
    throw new SignerError(`Expected a ${SIGNATURE_LENGTH}-byte signature`)
  }

  const rs = bytes.slice(0, -1)
  const recoveryId = toRecoveryId(BigInt(bytes.at(-1)!))
  const candidates = [recoveryId, 1 - recoveryId].map((id) => {
    const candidate = encodeSignature(rs, id)
    const pubKey = recoverPubKey(hexToBytes(digest), candidate)

    return { signature: candidate, signer: pubKeyToEthAddress(pubKey) }
  })
  const match = candidates.find(({ signer }) => signer === address)

  if (!match) {
    assertAccount(address, candidates[0]!.signer)
  }

  return match!.signature
}
