import * as v from 'valibot'
import { SignError } from './errors.js'
import { signDigest } from './signDigest.js'
import { assertSignOptions } from './options.js'
import { resolveSigner } from './resolveSigner.js'
import { bytesToHex } from '../../encoding/hex.js'
import { hashTypedData } from '../../encoding/eip712.js'
import { invalid, validateInput } from '../../errors/index.js'
import type { SignOptions } from './options.js'
import type {
  Hex,
  TypedData,
  InjectiveAddress,
  SigningClientContext,
} from '../../types/index.js'

export type SignedTypedData = {
  readonly address: InjectiveAddress
  /** 65 bytes, with 27 or 28 as `v`. */
  readonly signature: Hex
}

const createFieldsSchema = () =>
  v.array(v.object({ name: v.string(), type: v.string() }))

const createRecordSchema = () => v.record(v.string(), v.unknown())

const createTypedDataSchema = () =>
  v.object({
    primaryType: v.string(),
    domain: createRecordSchema(),
    message: createRecordSchema(),
    types: v.objectWithRest(
      { EIP712Domain: createFieldsSchema() },
      createFieldsSchema(),
    ),
  })

export type SignTypedDataError = SignError

export const SignTypedDataError = SignError

const toJsonValue = (value: unknown): unknown => {
  if (value instanceof Uint8Array) {
    return bytesToHex(value)
  }

  if (typeof value === 'bigint') {
    return value.toString()
  }

  if (Array.isArray(value)) {
    return value.map(toJsonValue)
  }

  return typeof value === 'object' && value !== null
    ? toJsonRecord(value)
    : value
}

const toJsonRecord = (value: object): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, toJsonValue(entry)]),
  )

/**
 * Signs EIP-712 typed data that is not a transaction, of any domain and chain.
 * `types` must include `EIP712Domain`. Nothing is sent. Cosmos signers can't sign
 * it, which is a `ValidationError`, but their session can.
 *
 * A signature of another account than the signer's is an `AccountMismatchError`,
 * also when a smart account made it.
 *
 * @example
 * ```ts
 * const { address, signature } = await signTypedData(client, {
 *   primaryType: 'Login',
 *   domain: { name: 'My App' },
 *   types: {
 *     Login: [{ name: 'nonce', type: 'uint256' }],
 *     EIP712Domain: [{ name: 'name', type: 'string' }],
 *   },
 *   message: { nonce: 1n },
 * })
 * ```
 *
 * @throws {@link SignTypedDataError}
 */
export const signTypedData = async (
  context: SigningClientContext,
  typedData: TypedData,
  options: SignOptions = {},
): Promise<SignedTypedData> => {
  const { types, domain, message, primaryType } = validateInput(
    createTypedDataSchema(),
    typedData,
  )

  assertSignOptions(options)

  const payload: TypedData = {
    types,
    primaryType,
    domain: toJsonRecord(domain),
    message: toJsonRecord(message),
  }
  const digest = hashTypedData(payload)
  const signer = await resolveSigner(context, options)

  if (signer.type === 'cosmos-direct' || signer.type === 'cosmos-amino') {
    throw invalid(
      'signer',
      'A Cosmos signer can not sign typed data. Use `signMessage`',
    )
  }

  const { address, signature } = await signDigest(signer, {
    digest,
    signal: options.signal,
    signWithWallet: (wallet) => wallet.signTypedData(payload),
  })

  return { address, signature }
}
