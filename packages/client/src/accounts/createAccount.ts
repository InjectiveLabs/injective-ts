import { toAccount } from 'viem/accounts'
import { secp256k1 } from '@noble/curves/secp256k1'
import {
  keccak256,
  hashDomain,
  hashStruct,
  hashMessage,
  stringToHex,
  hashTypedData,
  parseSignature,
  serializeTypedData,
  serializeTransaction,
  getTypesForEIP712Domain,
} from 'viem'
import { askWallet } from './errors.js'
import { checkSignature } from './signature.js'
import { bytesToHex, hexToBytes } from '../encoding/hex.js'
import { assertAccount } from '../signers/assertAccount.js'
import {
  ethToInjective,
  injectiveToEth,
  pubKeyToEthAddress,
} from '../encoding/address.js'
import type {
  Hex,
  LocalAccount,
  SignableMessage,
  TypedDataDefinition,
  TransactionSerializable,
} from 'viem'
import type { StoredAccount } from './types.js'

const DOMAIN_TYPE = 'EIP712Domain'

type TypedDataTypes = {
  EIP712Domain: { name: string; type: string }[]
  [name: string]: { name: string; type: string }[]
}

/** Typed data without any `bigint`, with addresses in lowercase. */
export type JsonTypedData = {
  types: TypedDataTypes
  primaryType: string
  domain: {
    name?: string
    version?: string
    chainId?: number | string
    verifyingContract?: string
    salt?: string
  }
  message: Record<string, unknown>
}

export type TypedDataRequest = {
  readonly data: JsonTypedData
  readonly digest: Hex
  readonly domainHash: Hex
  readonly messageHash?: Hex
}

export type TransactionRequest = {
  readonly digest: Hex
  readonly serialized: Hex
  readonly transaction: TransactionSerializable
}

export type WalletMethods = {
  signHash?(hash: Hex): Promise<string>
  signMessage(message: Hex): Promise<string>
  signTypedData(request: TypedDataRequest): Promise<string>
  signTransaction(request: TransactionRequest): Promise<string>
}

export const parseAddress = (address: string): Hex =>
  injectiveToEth(ethToInjective(address))

/** Also completes the `publicKey`, which viem expects to be uncompressed. */
export const parsePublicKey = (
  publicKey: string,
): Required<Pick<StoredAccount, 'address' | 'publicKey'>> => {
  const bytes = hexToBytes(publicKey)
  const address = pubKeyToEthAddress(bytes)
  const point = secp256k1.ProjectivePoint.fromHex(bytes)

  return { address, publicKey: bytesToHex(point.toRawBytes(false)) }
}

const toMessageBytes = (message: SignableMessage): Hex => {
  if (typeof message === 'string') {
    return stringToHex(message)
  }

  return typeof message.raw === 'string' ? message.raw : bytesToHex(message.raw)
}

const parseTypedData = (
  parameters: TypedDataDefinition<Record<string, unknown>, string>,
): TypedDataRequest => {
  const { primaryType, domain = {}, message = {} } = parameters
  const types = {
    [DOMAIN_TYPE]: getTypesForEIP712Domain({ domain }),
    ...parameters.types,
  } as TypedDataTypes
  const typedData = { types, domain, message, primaryType }
  const { message: jsonMessage = {}, ...json } = JSON.parse(
    serializeTypedData(typedData as any),
  )

  return {
    data: { ...json, message: jsonMessage },
    digest: hashTypedData(typedData as any),
    domainHash: hashDomain({ types, domain }),
    ...(primaryType !== DOMAIN_TYPE && {
      messageHash: hashStruct({ types, primaryType, data: message }),
    }),
  }
}

export const createAccount = (
  stored: StoredAccount,
  wallet: WalletMethods,
): LocalAccount => {
  const address = parseAddress(stored.address)
  const key = stored.publicKey && parsePublicKey(stored.publicKey)

  if (key) {
    assertAccount(address, key.address)
  }

  const sign = (digest: Hex, request: () => Promise<string>): Promise<Hex> =>
    askWallet(async () => checkSignature(address, digest, await request()))
  const { signHash } = wallet

  const account = toAccount({
    address,
    ...(signHash && { sign: ({ hash }) => sign(hash, () => signHash(hash)) }),
    signMessage: async ({ message }) => {
      const bytes = toMessageBytes(message)

      return sign(hashMessage({ raw: bytes }), () => wallet.signMessage(bytes))
    },
    signTypedData: async (parameters) => {
      const request = parseTypedData(parameters as any)

      return sign(request.digest, () => wallet.signTypedData(request))
    },
    signTransaction: async (transaction, options) => {
      const serializer = options?.serializer ?? serializeTransaction
      // The sidecars of blobs are sent along, but not signed.
      const signable: TransactionSerializable =
        transaction.type === 'eip4844'
          ? { ...transaction, sidecars: false }
          : transaction
      const serialized = await serializer(signable)
      const digest = keccak256(serialized)
      const signature = await sign(digest, () =>
        wallet.signTransaction({ digest, serialized, transaction: signable }),
      )

      return serializer(transaction, parseSignature(signature))
    },
  })

  return { ...account, ...(key && { publicKey: key.publicKey }) }
}
