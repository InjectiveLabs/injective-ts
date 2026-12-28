import * as v from 'valibot'
import { hkdf } from '@noble/hashes/hkdf'
import { sha256 } from '@noble/hashes/sha2'
import { utf8ToBytes } from '@noble/hashes/utils'
import { secp256k1 } from '@noble/curves/secp256k1'
import { askSigner } from '../tx/signing.js'
import { hexToBytes } from '../encoding/hex.js'
import { CLIENT_INTERNAL } from '../types/index.js'
import { createAddressSchema } from '../actions/schemas.js'
import { resolveSignerAddress } from '../actions/context.js'
import { recoverTypedDataPubKey } from '../encoding/eip712.js'
import { SignerError, AutosignError, parseUserInput } from '../errors/index.js'
import {
  normalizeAddress,
  pubKeyToInjectiveAddress,
} from '../encoding/address.js'
import {
  createNameSchema,
  createDeterministicDerivationSchema,
} from './schemas.js'
import type {
  Signer,
  RequestOptions,
  InjectiveAddress,
  InjectiveTypedData,
  SigningClientContext,
} from '../types/index.js'

const KEY_LENGTH = 32
const MAX_ATTEMPTS = 10

export const DEFAULT_PRODUCT = 'injective'
export const DEFAULT_DOMAIN_NAME = 'Injective'

/** The same wallet always gets the same session key. */
export type AutosignDerivationV1 = {
  readonly version: 'v1'
}

/** Like `v1`, but the key also depends on the chain id and on the origin. */
export type AutosignDerivationV2 = {
  readonly version: 'v2'
  /** The origin of the app, e.g. `https://app.example.com`. */
  readonly origin: string
}

/** A random session key, which can't be derived again once it is lost. */
export type AutosignDerivationEphemeral = {
  readonly version: 'ephemeral'
}

export type DeterministicAutosignDerivation =
  | AutosignDerivationV1
  | AutosignDerivationV2

export type AutosignDerivation =
  | DeterministicAutosignDerivation
  | AutosignDerivationEphemeral

export type AutosignPayloadParams = {
  /** Defaults to `injective`. */
  readonly product?: string
  /** The `inj1` address of the primary wallet. */
  readonly injectiveAddress: string
} & (
  | { readonly version?: 'v1'; readonly network: string }
  | {
      readonly version: 'v2'
      readonly chainId: string
      readonly origin: string
    }
)

export type AutosignTypedDataParams = {
  readonly payload: string
  /** Defaults to `Injective`. */
  readonly domainName?: string
  /** The one of the payload. Defaults to `v1`. */
  readonly version?: 'v1' | 'v2'
}

export type AutosignSignatureParams = {
  /** The text that was signed. */
  readonly payload: string
  /** As the wallet returned it: hex or base64. */
  readonly signature: string
  /** Defaults to `v1`. */
  readonly version?: 'v1' | 'v2'
}

export type DeriveAutosignKeyRequest = {
  /** Defaults to `injective`. */
  readonly product?: string
  /** Defaults to the name of the client's network. */
  readonly network?: string
  /** The EIP-712 domain that EVM wallets show. Defaults to `Injective`. */
  readonly domainName?: string
  /** Defaults to `v1`. */
  readonly derivation?: DeterministicAutosignDerivation
}

export type AutosignKey = {
  readonly primaryAddress: InjectiveAddress
  readonly sessionAddress: InjectiveAddress
  readonly privateKey: Uint8Array
}

const createPayloadSchema = () =>
  v.variant('version', [
    v.object({
      version: v.optional(v.literal('v1'), 'v1'),
      network: createNameSchema(),
      injectiveAddress: createAddressSchema(),
      product: v.optional(createNameSchema(), DEFAULT_PRODUCT),
    }),
    v.object({
      version: v.literal('v2'),
      origin: createNameSchema(),
      chainId: createNameSchema(),
      injectiveAddress: createAddressSchema(),
      product: v.optional(createNameSchema(), DEFAULT_PRODUCT),
    }),
  ])

const createSignedTextEntries = () => ({
  payload: createNameSchema(),
  version: v.optional(v.picklist(['v1', 'v2']), 'v1'),
})

const createTypedDataSchema = () =>
  v.object({
    ...createSignedTextEntries(),
    domainName: v.optional(createNameSchema(), DEFAULT_DOMAIN_NAME),
  })

const createDeriveRequestSchema = () =>
  v.object({
    product: v.optional(createNameSchema()),
    network: v.optional(createNameSchema()),
    domainName: v.optional(createNameSchema()),
    derivation: v.optional(createDeterministicDerivationSchema(), {
      version: 'v1',
    }),
  })

/**
 * Builds the text that the primary wallet signs to get its session key.
 *
 * @example
 * ```ts
 * const payload = buildAutosignPayload({
 *   network: 'mainnet',
 *   injectiveAddress: 'inj1...',
 * })
 * ```
 *
 * @throws `ValidationError`
 */
export const buildAutosignPayload = (params: AutosignPayloadParams): string => {
  const input = parseUserInput(createPayloadSchema(), params)
  const { product, injectiveAddress } = input

  return input.version === 'v2'
    ? `${product} session key v2 | ${input.chainId} | ${input.origin} | ${injectiveAddress}`
    : `${product} session key v1 | ${input.network} | ${injectiveAddress}`
}

/**
 * Builds what an EVM wallet signs to get its session key. It names no chain, so
 * that the wallet can sign it whatever chain it is connected to.
 *
 * @example
 * ```ts
 * const typedData = buildAutosignTypedData({ payload })
 * ```
 *
 * @throws `ValidationError`
 */
export const buildAutosignTypedData = (
  params: AutosignTypedDataParams,
): InjectiveTypedData => {
  const { payload, version, domainName } = parseUserInput(
    createTypedDataSchema(),
    params,
  )
  const isV2 = version === 'v2'

  return {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        ...(isV2 ? [{ name: 'version', type: 'string' }] : []),
      ],
      AutoSign: [{ name: 'message', type: 'string' }],
    },
    primaryType: 'AutoSign',
    domain: { name: domainName, ...(isV2 && { version: '2' }) },
    message: { message: payload },
  }
}

const assertSignature: (signature: unknown) => asserts signature is string = (
  signature,
) => {
  if (typeof signature !== 'string') {
    throw new SignerError('The wallet did not return its signature as a text')
  }
}

const decodeSignature = (signature: string): Uint8Array => {
  assertSignature(signature)

  const value = signature.replace(/^0x/, '')

  if (/^(?:[0-9a-f]{2})+$/i.test(value)) {
    return hexToBytes(value)
  }

  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
  } catch {
    return utf8ToBytes(signature)
  }
}

const findValidKey = (generate: (index: number) => Uint8Array): Uint8Array => {
  for (let index = 0; index < MAX_ATTEMPTS; index += 1) {
    const key = generate(index)

    if (secp256k1.utils.isValidPrivateKey(key)) {
      return key
    }
  }

  throw new AutosignError('Could not derive a valid session key')
}

/**
 * Derives the private key of the session from the signature of the primary
 * wallet. It depends on every byte of it, so pass it exactly as returned.
 *
 * @example
 * ```ts
 * const privateKey = deriveAutosignKeyFromSignature({ payload, signature })
 * ```
 *
 * @throws `ValidationError` when the payload or the version is invalid.
 * @throws {@link SignerError} when the signature is empty or no text.
 * @throws {@link AutosignError} when no valid key can be derived.
 */
export const deriveAutosignKeyFromSignature = (
  params: AutosignSignatureParams,
): Uint8Array => {
  const { payload, version } = parseUserInput(
    v.object(createSignedTextEntries()),
    params,
  )
  const signatureBytes = decodeSignature(params.signature)

  if (signatureBytes.length === 0) {
    throw new SignerError('The wallet returned an empty signature')
  }

  const salt = sha256(utf8ToBytes(payload))

  return findValidKey((index) =>
    hkdf(
      sha256,
      signatureBytes,
      salt,
      utf8ToBytes(`${payload}:deterministic autosign key ${version}:${index}`),
      KEY_LENGTH,
    ),
  )
}

/**
 * Generates a random private key for a session.
 *
 * @example
 * ```ts
 * const privateKey = generateEphemeralAutosignKey()
 * ```
 *
 * @throws {@link AutosignError} when no valid key can be generated.
 */
export const generateEphemeralAutosignKey = (): Uint8Array =>
  findValidKey(() => crypto.getRandomValues(new Uint8Array(KEY_LENGTH)))

export const toSessionAddress = (privateKey: Uint8Array): InjectiveAddress =>
  pubKeyToInjectiveAddress(secp256k1.getPublicKey(privateKey, true))

const assertSignedBy = (address: string, expected: InjectiveAddress): void => {
  if (address !== expected) {
    throw new SignerError(
      `Expected a signature of ${expected}, but the wallet uses ${address}. ` +
        'Its account may have changed in the meantime',
    )
  }
}

const recoverSigner = (
  typedData: InjectiveTypedData,
  signature: string,
): InjectiveAddress => {
  try {
    return pubKeyToInjectiveAddress(
      recoverTypedDataPubKey(typedData, signature),
    )
  } catch (error) {
    throw error instanceof SignerError
      ? error
      : new SignerError('The signature is invalid', { cause: error })
  }
}

type SignPayloadParams = {
  readonly chainId: string
  readonly payload: string
  readonly typedData: InjectiveTypedData
  readonly injectiveAddress: InjectiveAddress
}

const signPayload = async (
  signer: Signer,
  { chainId, payload, typedData, injectiveAddress }: SignPayloadParams,
): Promise<string> => {
  switch (signer.type) {
    case 'eip712': {
      const signature = await signer.signTypedData(typedData)

      assertSignature(signature)
      assertSignedBy(recoverSigner(typedData, signature), injectiveAddress)

      return signature
    }
    case 'cosmos-amino':
    case 'cosmos-direct': {
      if (!signer.signArbitrary) {
        throw new SignerError(
          'The wallet can not sign texts, which deriving a session key needs. ' +
            'Use a signer with `signArbitrary`, or an ephemeral key',
        )
      }

      const { address } = await signer.getAccount()

      assertSignedBy(normalizeAddress(address), injectiveAddress)

      const signature = await signer.signArbitrary(chainId, address, payload)
      const { address: currentAddress } = await signer.getAccount()

      assertSignature(signature)
      assertSignedBy(normalizeAddress(currentAddress), injectiveAddress)

      return signature
    }
    case 'digest':
      throw new SignerError(
        'A session key can not be derived with a digest signer. Use an ' +
          '`eip712` signer, one with `signArbitrary`, or an ephemeral key',
      )
  }
}

/**
 * Asks the primary wallet for a signature and derives its session key from it.
 * Nothing is stored or sent. A wallet that signs with another account than it
 * had at first is a `SignerError`.
 *
 * @example
 * ```ts
 * const { sessionAddress, privateKey } = await deriveAutosignKey(client)
 * ```
 *
 * @throws `DeriveKeyError`
 */
export const deriveAutosignKey = async (
  context: SigningClientContext,
  request: DeriveAutosignKeyRequest = {},
  options: Pick<RequestOptions, 'signal'> = {},
): Promise<AutosignKey> => {
  const { signer, network: config } = context[CLIENT_INTERNAL]
  const { signal } = options
  const {
    product,
    domainName,
    derivation,
    network = config.name,
  } = parseUserInput(createDeriveRequestSchema(), request)
  const { chainId } = config
  const { version } = derivation
  const injectiveAddress = await resolveSignerAddress(context, 'signer', signal)
  const payload = buildAutosignPayload(
    derivation.version === 'v2'
      ? { ...derivation, product, chainId, injectiveAddress }
      : { ...derivation, product, network, injectiveAddress },
  )
  const typedData = buildAutosignTypedData({ payload, version, domainName })
  const signature = await askSigner(
    () =>
      signPayload(signer, { chainId, payload, typedData, injectiveAddress }),
    signal,
  )
  const privateKey = deriveAutosignKeyFromSignature({
    payload,
    version,
    signature,
  })

  return {
    privateKey,
    primaryAddress: injectiveAddress,
    sessionAddress: toSessionAddress(privateKey),
  }
}
