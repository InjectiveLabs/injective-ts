import { keccak_256 } from '@noble/hashes/sha3'
import { utf8ToBytes } from '@noble/hashes/utils'
import { stringifyGoJson } from './json.js'
import { invalid } from '../errors/index.js'
import type { TxFee, AminoMsg, EncodedMsg, StdSignDoc } from '../types/index.js'

export type StdSignDocParams = {
  readonly chainId: string
  readonly accountNumber: bigint
  readonly sequence: bigint
  readonly timeoutHeight?: bigint
  readonly memo?: string
  readonly fee: TxFee
  readonly msgs: readonly EncodedMsg[]
}

export const toAminoMsg = (msg: EncodedMsg, path = ''): AminoMsg => {
  if (!msg.toAmino) {
    throw invalid(path, `${msg.typeUrl} has no Amino encoding`)
  }

  return msg.toAmino()
}

export const toAminoMsgs = (msgs: readonly EncodedMsg[]): AminoMsg[] =>
  msgs.map((msg, index) => toAminoMsg(msg, `msgs.${index}`))

/** Builds the document that Amino wallets sign. */
export const buildStdSignDoc = ({
  fee,
  msgs,
  chainId,
  sequence,
  accountNumber,
  memo = '',
  timeoutHeight = 0n,
}: StdSignDocParams): StdSignDoc => ({
  memo,
  chain_id: chainId,
  sequence: sequence.toString(),
  account_number: accountNumber.toString(),
  // The chain leaves a zero height out of the bytes it verifies.
  ...(timeoutHeight > 0n && { timeout_height: timeoutHeight.toString() }),
  fee: {
    gas: fee.gas.toString(),
    amount: fee.amount.map(({ denom, amount }) => ({ denom, amount })),
    ...(fee.payer && { payer: fee.payer }),
    ...(fee.granter && { granter: fee.granter }),
  },
  msgs: toAminoMsgs(msgs),
})

const sortKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortKeys)
  }

  if (typeof value !== 'object' || value === null) {
    return value
  }

  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => [key, sortKeys(entry)]),
  )
}

/** The canonical JSON bytes that are signed: sorted keys, Go escaping. */
export const serializeStdSignDoc = (signDoc: StdSignDoc): Uint8Array =>
  utf8ToBytes(stringifyGoJson(sortKeys(signDoc)))

/** The digest to sign in Amino mode. Injective uses keccak256, not SHA-256. */
export const computeAminoSignDigest = (signDoc: StdSignDoc): Uint8Array =>
  keccak_256(serializeStdSignDoc(signDoc))
