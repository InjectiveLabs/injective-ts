import { sha256 } from '@noble/hashes/sha2'
import { keccak_256 } from '@noble/hashes/sha3'
import { bytesToHex } from '@noble/hashes/utils'
import { BaseAccount } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/auth/v1beta1/auth_pb'
import { EthAccount } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/account_pb'
import { SignMode } from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/signing/v1beta1/signing_pb'
import { PubKey } from '@injectivelabs/core-proto-ts-v2/generated/injective/crypto/v1beta1/ethsecp256k1/keys_pb'
import { ExtensionOptionsWeb3Tx } from '@injectivelabs/core-proto-ts-v2/generated/injective/types/v1beta1/tx_ext_pb'
import {
  TxRaw,
  TxBody,
  SignDoc,
  AuthInfo,
} from '@injectivelabs/core-proto-ts-v2/generated/cosmos/tx/v1beta1/tx_pb'
import { UnexpectedResponseError } from '../errors/index.js'
import type {
  TxFee,
  EncodedMsg,
  AccountInfo,
  SignDocBytes,
} from '../types/index.js'

/** The type of the public keys of Injective accounts. */
export const PUBKEY_TYPE_URL = '/injective.crypto.v1beta1.ethsecp256k1.PubKey'
export const ETH_ACCOUNT_TYPE_URL = '/injective.types.v1beta1.EthAccount'
export const BASE_ACCOUNT_TYPE_URL = '/cosmos.auth.v1beta1.BaseAccount'
export const WEB3_EXT_TYPE_URL =
  '/injective.types.v1beta1.ExtensionOptionsWeb3Tx'

/** Values of `cosmos.tx.signing.v1beta1.SignMode`. */
export const SIGN_MODE = {
  direct: SignMode.DIRECT,
  aminoJson: SignMode.LEGACY_AMINO_JSON,
  eip712V2: SignMode.EIP712_V2,
} as const

/** A `google.protobuf.Any`: an encoded message with its type. */
export type ProtoAny = {
  /** With the leading slash. */
  readonly typeUrl: string
  readonly value: Uint8Array
}

/** `aminoJson` is also the mode of EIP-712 V1 signatures. */
export type SignModeName = keyof typeof SIGN_MODE

export type TxBodyParams = {
  readonly msgs: readonly EncodedMsg[]
  readonly memo?: string
  readonly timeoutHeight?: bigint
  readonly extensionOptions?: readonly ProtoAny[]
}

export type TxSignerInfo = {
  readonly pubKey: Uint8Array
  readonly sequence: bigint
  readonly signMode: SignModeName
}

export type AuthInfoParams = {
  readonly signerInfos: readonly TxSignerInfo[]
  readonly fee: TxFee
}

export type TxRawParams = {
  readonly bodyBytes: Uint8Array
  readonly authInfoBytes: Uint8Array
  readonly signatures: readonly Uint8Array[]
}

export type Web3ExtensionParams = {
  /** The `chainId` of the signed EIP-712 domain. */
  readonly typedDataChainId: number
  readonly feePayer?: string
  readonly feePayerSig?: Uint8Array
}

/** Wraps a compressed secp256k1 public key the way transactions carry it. */
export const encodePubKeyAny = (pubKey: Uint8Array): ProtoAny => ({
  typeUrl: PUBKEY_TYPE_URL,
  value: PubKey.toBinary({ key: pubKey }),
})

const decodeBaseAccount = ({ typeUrl, value }: ProtoAny): BaseAccount => {
  if (typeUrl === BASE_ACCOUNT_TYPE_URL) {
    return BaseAccount.fromBinary(value)
  }

  if (typeUrl !== ETH_ACCOUNT_TYPE_URL) {
    throw new UnexpectedResponseError(`Unsupported account type: ${typeUrl}`)
  }

  const { baseAccount } = EthAccount.fromBinary(value)

  if (!baseAccount) {
    throw new UnexpectedResponseError('The account has no base account')
  }

  return baseAccount
}

export const decodeAccountAny = (any: ProtoAny): AccountInfo => {
  const { address, pubKey, sequence, accountNumber } = decodeBaseAccount(any)
  const account = { address, sequence, accountNumber }

  return pubKey
    ? { ...account, pubKey: PubKey.fromBinary(pubKey.value).key }
    : account
}

/** Returns the encoded `TxBody`. */
export const buildTxBody = ({
  msgs,
  memo = '',
  timeoutHeight = 0n,
  extensionOptions = [],
}: TxBodyParams): Uint8Array =>
  TxBody.toBinary(
    TxBody.create({
      memo,
      timeoutHeight,
      messages: msgs.map(({ typeUrl, value }) => ({ typeUrl, value })),
      extensionOptions: [...extensionOptions],
    }),
  )

/** Returns the encoded `AuthInfo`. */
export const buildAuthInfo = ({
  signerInfos,
  fee,
}: AuthInfoParams): Uint8Array =>
  AuthInfo.toBinary(
    AuthInfo.create({
      signerInfos: signerInfos.map(({ pubKey, sequence, signMode }) => ({
        sequence,
        publicKey: encodePubKeyAny(pubKey),
        modeInfo: {
          sum: { oneofKind: 'single', single: { mode: SIGN_MODE[signMode] } },
        },
      })),
      fee: {
        gasLimit: fee.gas,
        payer: fee.payer ?? '',
        granter: fee.granter ?? '',
        amount: fee.amount.map(({ denom, amount }) => ({ denom, amount })),
      },
    }),
  )

/** Returns the encoded `SignDoc`. */
export const buildSignDoc = ({
  chainId,
  bodyBytes,
  authInfoBytes,
  accountNumber,
}: SignDocBytes): Uint8Array =>
  SignDoc.toBinary({ chainId, bodyBytes, authInfoBytes, accountNumber })

/** Returns the encoded `TxRaw`, ready to be broadcast. */
export const buildTxRaw = ({
  bodyBytes,
  authInfoBytes,
  signatures,
}: TxRawParams): Uint8Array =>
  TxRaw.toBinary({ bodyBytes, authInfoBytes, signatures: [...signatures] })

/** The digest to sign in direct mode. Injective uses keccak256, not SHA-256. */
export const computeDirectSignDigest = (signDocBytes: Uint8Array): Uint8Array =>
  keccak_256(signDocBytes)

/** The hash the transaction is known by, in uppercase hex without prefix. */
export const computeTxHash = (txRawBytes: Uint8Array): string =>
  bytesToHex(sha256(txRawBytes)).toUpperCase()

/** The body extension that every EIP-712 transaction needs. */
export const encodeWeb3Extension = ({
  typedDataChainId,
  feePayer = '',
  feePayerSig = new Uint8Array(),
}: Web3ExtensionParams): ProtoAny => ({
  typeUrl: WEB3_EXT_TYPE_URL,
  value: ExtensionOptionsWeb3Tx.toBinary({
    feePayer,
    feePayerSig,
    typedDataChainID: BigInt(typedDataChainId),
  }),
})
